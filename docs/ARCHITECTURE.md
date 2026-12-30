# Nexus — Architecture

Nexus is an AI project management platform. Teams manage projects, tasks, deadlines and
risks. An autonomous project manager agent answers questions from real workspace data,
computes risk findings deterministically, and asks for human approval before it changes data.

## 1. System overview

```
+---------------------------+        HTTPS / JSON + SSE        +---------------------------+
|  Next.js 15 (App Router)  |  ----------------------------->  |  FastAPI (Python 3.11)    |
|  TypeScript, Tailwind     |  Bearer JWT, X-Workspace-Id     |  SQLAlchemy 2, Pydantic 2 |
|  shadcn/ui, Recharts      |  <-----------------------------  |  Alembic, APScheduler     |
|  dnd-kit (Kanban)         |        REST + event stream       +-------------+-------------+
+---------------------------+                                                  |
                                                                               | SQL (psycopg 3)
                                                              +----------------v----------------+
                                                              |  PostgreSQL                     |
                                                              |  business data + checkpoints    |
                                                              |  + risk history + audit logs    |
                                                              +---------------------------------+
                                                                               |
                                                              +----------------v----------------+
                                                              |  Gemini API (LangGraph agent)   |
                                                              +---------------------------------+
```

Layers in the backend (`backend/app/`):

| Layer | Folder | Responsibility |
|---|---|---|
| API | `api/` | HTTP routes, auth dependencies, error mapping |
| Schemas | `schemas/` | Pydantic request/response contracts |
| Services | `services/` | Business logic, database operations, transactions |
| Risk engine | `services/risk.py` | Deterministic metrics and findings (no LLM) |
| Agent | `agents/` | LangGraph workflow, state, prompts, tool registry, LLM client |
| Models | `models/` | SQLAlchemy ORM (the only place that defines tables) |
| Core | `core/` | Settings, security, errors, rate limit, logging |
| Database | `database/` | Engine/session factory, seed data |

## 2. Database schema

All primary keys are UUID (`gen_random_uuid()`). All business tables have `created_at`
(default `now()`). Mutable tables also have `updated_at` (set by ORM).

| Table | Key columns | Constraints / indexes |
|---|---|---|
| `users` | id, email, password_hash, full_name, preferences (jsonb) | unique(email) |
| `workspaces` | id, name, slug, description, created_by | unique(slug) |
| `workspace_members` | workspace_id, user_id, role (owner/admin/member) | unique(workspace_id, user_id), indexes on both FKs |
| `projects` | id, workspace_id, name, key, description, status (planning/active/on_hold/completed/archived), priority, color, start_date, due_date, created_by, archived_at | index(workspace_id, status), unique(workspace_id, key) |
| `project_members` | project_id, user_id | unique(project_id, user_id) |
| `tasks` | id, workspace_id, project_id, title, description, status (backlog/todo/in_progress/in_review/done), priority (low/medium/high/urgent), assignee_id, reporter_id, due_date, position, completed_at, is_critical | index(project_id, status), index(assignee_id), index(workspace_id, due_date) |
| `task_dependencies` | id, task_id, depends_on_task_id | unique(task_id, depends_on_task_id), check task_id <> depends_on_task_id; service rejects cycles |
| `comments` | id, task_id, author_id, body | index(task_id) |
| `project_risk_history` | id, workspace_id, project_id, risk_level, score, findings (jsonb), source (agent/scheduled/manual), run_id | index(project_id, created_at) |
| `monitor_alerts` | id, workspace_id, project_id, finding_key, category, severity, message, status (open/resolved), last_seen_at | unique(project_id, finding_key, status_open flag) |
| `agent_conversations` | id, workspace_id, user_id, project_id, title | index(workspace_id, user_id) |
| `agent_messages` | id, conversation_id, role, content, events (jsonb) | index(conversation_id, created_at) |
| `agent_runs` | id, workspace_id, user_id, conversation_id, status, intent, mode (llm/offline), grounding (passed/fallback/offline), prompt_version (prompt constant at run time), plan, tool_calls, tool_results, risk_findings, final_response, error, started_at, finished_at | index(conversation_id) |
| `agent_proposals` | id, workspace_id, project_id, run_id, conversation_id, created_by, action_type, tool_name, arguments (jsonb), current_values, proposed_values, explanation, status (pending/approved/rejected/executed/failed/expired/stale), idempotency_key (unique), decided_by, decided_at, expires_at, expected_updated_at, executed_at, result, error | index(workspace_id, status) |
| `audit_logs` | id, workspace_id, actor_id, action, entity_type, entity_id, metadata (jsonb) | index(workspace_id, created_at) |
| `agent_memory` | id, workspace_id, user_id, project_id, kind (preference/decision/project_context), content, source | index(workspace_id, project_id) |
| LangGraph checkpointer tables | created by `PostgresSaver.setup()` | scoped by `thread_id = workspace:user:conversation` |

Workspace isolation: every service query requires `workspace_id` from the authenticated
membership check. Membership is verified on every request through `get_membership`
(reads `X-Workspace-Id` or falls back to the user's first workspace). Project-scoped
resources are looked up with `WHERE id = :id AND workspace_id = :workspace_id`.

## 3. API contracts

All endpoints are under `/api`. Errors use one shape:

```json
{"error": {"code": "not_found", "message": "Project not found", "details": null}}
```

### Auth
| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/signup` | Create user + workspace. Returns token + user. |
| POST | `/api/auth/login` | Email/password login. Returns token + user. |
| GET | `/api/auth/me` | Current user + workspaces. |

### Workspaces
| Method | Path | Description |
|---|---|---|
| GET | `/api/workspaces` | Workspaces of the current user |
| POST | `/api/workspaces` | Create workspace |
| GET | `/api/workspaces/members` | Members for team workload / assignment |
| POST | `/api/workspaces/members` | Invite an existing user to the workspace by email; creates a pending invitation (owner/admin only) |
| GET | `/api/workspaces/invitations` | Pending invitations of the workspace ("waiting for approval") |
| GET | `/api/workspaces/invitations/me` | Pending invitations for the signed-in user's email |
| POST | `/api/workspaces/invitations/{id}/accept` | Accept your invitation and join the workspace |
| POST | `/api/workspaces/invitations/{id}/decline` | Decline your invitation |
| GET | `/api/notifications` | Notification feed for the active workspace and signed-in user: workspace invitations, open project alerts, task and project deadline reminders, tasks assigned by the AI project manager, and completed projects |
| PATCH | `/api/workspaces/members/{user_id}/role` | Promote a member to admin or demote an admin to member (owner only; owner role is fixed) |
| DELETE | `/api/workspaces/members/{user_id}` | Remove a member (owner/admin only) |
| PATCH | `/api/workspaces` | Rename workspace / update preferences |

### Projects
`GET /api/projects`, `POST /api/projects`, `GET /api/projects/{project_id}`,
`PATCH /api/projects/{project_id}`, `DELETE /api/projects/{project_id}` (archive),
`POST /api/projects/{project_id}/restore`, `POST /api/projects/{project_id}/members`,
`DELETE /api/projects/{project_id}/members/{user_id}`, `GET /api/projects/{project_id}/tasks`,
`POST /api/projects/{project_id}/tasks`.

### Tasks
`GET /api/projects/{project_id}/tasks`, `POST /api/projects/{project_id}/tasks`,
`GET /api/tasks/{task_id}`, `PATCH /api/tasks/{task_id}`, `DELETE /api/tasks/{task_id}`,
`POST /api/tasks/{task_id}/dependencies`, `DELETE /api/tasks/{task_id}/dependencies/{dep_id}`,
`GET /api/tasks/{task_id}/comments`, `POST /api/tasks/{task_id}/comments`.
`GET /api/tasks` returns the current user's tasks (My Tasks).

### Dashboard / activity
`GET /api/dashboard`, `GET /api/activity`.

### AI
| Method | Path | Description |
|---|---|---|
| POST | `/api/ai/chat` | SSE stream: `token`, `node`, `tool`, `proposal`, `done`, `error` events |
| GET | `/api/ai/conversations` | Conversations of current user in workspace |
| GET | `/api/ai/conversations/{id}` | Messages, runs, proposals of one conversation |
| PATCH | `/api/ai/conversations/{id}/context` | Bind a project to a conversation (or clear it) |
| DELETE | `/api/ai/conversations/{id}` | Delete a conversation of the current user |
| GET | `/api/ai/runs/{run_id}` | One run with tool calls and results |
| GET | `/api/ai/proposals` | Proposals (`?status=pending`, `?conversation_id=`, `?project_id=`) |
| GET | `/api/ai/proposals/{id}` | One proposal with current and proposed values |
| POST | `/api/ai/proposals/{id}/approve` | Approve + execute (idempotent, refuses expired/stale/rejected/decided proposals) |
| POST | `/api/ai/proposals/{id}/reject` | Reject (idempotent) |
| GET | `/api/ai/config` | Agent mode (`llm` / `offline`), model, suggested questions |

### Monitoring
`GET /api/projects/{project_id}/health` (latest assessment),
`POST /api/projects/{project_id}/analyze` (run analysis now, writes risk history and alerts),
`GET /api/projects/{project_id}/risk-history`, `GET /api/monitoring/alerts` (`?status=open|resolved`),
`POST /api/monitoring/run` (run the scheduled checks for the whole workspace now).
A daily APScheduler job runs the same checks at `MONITOR_HOUR_UTC` when `MONITOR_ENABLED=true`.

### Reports
`GET /api/reports/summary` — computed report data for the Reports page.

## 4. LangGraph workflow

```
START -> classify_intent -> retrieve_context -> plan_execution -> resolve_arguments -> execute_tools
      -> validate_results -> risk_analysis -> (needs_approval?) -> propose_actions
      -> human_approval (interrupt) --approve--> execute_actions -> final_response -> END
                                    --reject---> final_response -> END
```

* `classify_intent`: information | analytical | action | report | general.
* `retrieve_context`: scopes and loads project(s), membership, short-term memory
  (conversation history from PostgreSQL checkpointer), long-term memory
  (`agent_memory`: user preferences, project context, previous approved decisions).
  Project resolution order: project named in the message, project bound to the
  conversation (`PATCH /api/ai/conversations/{id}/context`), the only active project,
  else the active project with the nearest deadline.
* `plan_execution`: decides which read tools are needed and with which filter
  arguments. No unnecessary tools. In LLM mode this is one structured LLM call
  (`ExecutionPlan`), not a model-driven function-calling loop. Each `tools` entry is
  `{name, arguments}`; a legacy plain name string is normalized to `arguments: {}`.
  Unknown or write tool names are dropped (plan salvage), but an invalid argument set
  is never silently defaulted: it fails honestly in `resolve_arguments`. The planner
  prompt includes each read tool's argument schema and the rule that "overdue" means
  due before today and not done (use `get_overdue_tasks`, not `status=todo`).
  `execute_tools` runs the listed tools in a fixed order and the graph does not
  re-plan or retry. Only the eight read tools are offered to the planner;
  `create_task` and `update_task` go to `propose_actions`. This is a deliberate
  tradeoff: predictable order and bounded LLM cost (one call per node), but no
  adaptive tool calling. The plan object stores the **pre-resolution** `calls`
  exactly as the planner produced them, plus a separate `fallback_reason` when the
  basic planner was used; `resolve_arguments` never overwrites `calls`.
* `resolve_arguments`: code-side resolution before any tool runs. The model may
  choose filters, never scope. `workspace_id` and `user_id` always come from the
  authenticated session; any model-supplied scope field is stripped and ignored, and
  `me` / `myself` resolves to the signed-in user. Project and member names resolve to
  ids only inside the authenticated workspace, so a name from another workspace never
  resolves. A unique match proceeds with the resolved ids. Zero or multiple matches,
  or an invalid argument set (for example an invalid enum value or an unknown
  argument name), run no tool and never fall back to tool defaults: the run ends with
  status `completed` and an honest message that names what could not be resolved,
  listing candidates when the name is ambiguous. Nothing pauses. Resolved arguments
  are validated against each read tool's Pydantic argument model before execution.
  The outcome is stored separately on `agent_runs.plan.resolution` (status, message,
  unresolved, and `resolved_calls`), also emitted as a `resolution` event. The
  pre-resolution `plan.calls` is preserved for diagnosis.
* `execute_tools`: runs read tools with the validated, resolved arguments and records
  each call + result in state and DB. Action requests are routed to the proposal
  path, not executed here.
* `validate_results`: checks only the tool envelope: each result must have `ok` true,
  and the node records tools whose `data` is empty. It does not re-check result schemas
  or verify content facts. Argument validation and output shapes are enforced inside
  the tool layer (`run_read_tool` with Pydantic argument models). A failed or empty
  result does not stop the graph; it is passed to the final response step, which
  reports the error.
* `risk_analysis`: deterministic risk engine, optionally summarized by the LLM.
* `propose_actions`: builds structured proposals (current values, proposed values,
  explanation) and stores them with idempotency key and 24 h expiry. A proposal cannot
  be edited. It can only be approved or rejected; to change it, reject it and ask again.
* `human_approval`: LangGraph `interrupt()`; the run pauses. Approval comes only from
  the REST endpoints, never from LLM text.
* `execute_actions`: replay role. On the normal approve path the REST endpoint has
  already executed the proposal in one transaction (approval + task write + status
  `executed` + audit entries). When the graph resumes with an `approved` decision,
  this node calls `approve_proposal`, which sees the `executed` proposal and returns
  its stored result without executing again. The node fills `execution_results` so
  `final_response` can write the execution message. If the graph is resumed without a
  prior REST execution (for example a retry), the same service call executes once.

Proposal lifecycle and reconciliation: `reconcile_proposals` runs when proposals are
listed (lazy sweep) and in the daily monitoring job (`run_scheduled_monitoring`). It
locks and marks pending rows whose `expires_at` has passed as `expired`, so repeated
or concurrent sweeps do nothing for rows that are already expired. It also finalizes
any terminal proposal (`executed`, `rejected`, `expired`, `failed`, `stale`) whose run
is still `awaiting_approval`. Finalization locks the proposal and run rows, checks the
run status first (a completed run is a no-op), then resumes the graph on the same
thread with that proposal's stored outcome as the decision. If there is no checkpoint
or matching interrupt, the outcome message is written to the conversation directly and
the run is marked completed. Errors are isolated per proposal: the sweep logs the
error and continues with the other proposals. The approve endpoint also checks
`expires_at < now` directly before executing (for pending rows): an expired proposal is
marked `expired` and the request returns 409 without executing.

Expiry finalizes the paused run the same way as a rejection: the graph is resumed with
an `expired` decision, `route_after_approval` sends it to `final_response`, and
`compose_expiry_message` becomes the run's `final_response`. A rejection resumes the
graph the same way and writes `compose_rejection_message`. A domain failure during
execution marks the proposal `failed` and finalizes the run with a failure message
(`compose_failure_message`), so the run is not left paused. Each transition to a
terminal state happens once, so a later sweep or approve call does not finalize or
append again.

Stale proposals (TOCTOU guard): when an `update_task` proposal is created, the target
task's `updated_at` is stored as `expected_updated_at`. At approval time, before any
write and in the same transaction, the target row is locked with `SELECT ... FOR
UPDATE` and compared with `expected_updated_at`. A mismatch marks the proposal `stale`
(a terminal state, not `failed`), finalizes the run with a "board changed — please
re-propose it" message, and returns 409 without writing any task change. For
`create_task` proposals the preconditions are: the project is not archived and the
assignee is still a workspace member; the same `stale` outcome applies when either no
longer holds. The row lock is held from the comparison through commit.

Freshness is fail-closed: unknown is not verified. An `update_task` proposal with
`expected_updated_at` NULL is treated as `stale` at approval time, with the same
outcome as a changed task (status `stale`, `agent.proposal_stale` audit entry, run
finalized with the re-propose message, HTTP 409, no task write). The 24 hour TTL
bounds the legacy set: rows created before migration `e4f5a6b7c8d9_proposal_stale_state`
cannot stay pending beyond `expires_at`. Migration `f5a6b7c8d9e0_freshness_invariants`
marks legacy pending `update_task` proposals with a NULL snapshot as `stale`; the
existing `reconcile_proposals` sweep finalizes their paused runs. Timestamps are not
backfilled. `create_task` proposals store no timestamp and use only the
project/assignee preconditions above.

Two schema-level invariants keep freshness checks from being skipped:

* **Model layer:** `Task.updated_at` has `onupdate=func.now()`, so any ORM or Core
  update bumps it with the database clock. Service code does not set it by hand. The
  dependency add/remove paths and a dependency-only task update touch the row
  explicitly with `func.now()` because no other task column changes there, so
  `onupdate` would not fire.
* **Database layer:** `agent_proposals` has check constraint
  `ck_agent_proposals_update_snapshot`: `tool_name <> 'update_task' OR status <>
  'pending' OR expected_updated_at IS NOT NULL`. Historical rows are exempt; only
  live (pending) proposals must carry a snapshot. Proposal creation raises an error
  when an `update_task` proposal has no snapshot.

Adding a comment does not bump `task.updated_at`: a proposal changes task fields,
not discussion. A proposal created before a comment stays fresh and can be approved
after the comment is added.

State is a `TypedDict`; persistent checkpointer is `PostgresSaver`. Thread id is
`{workspace_id}:{user_id}:{conversation_id}` so state never crosses users or workspaces.

Tools (`agents/tools/`): `get_project_status`, `get_project_tasks`, `get_overdue_tasks`,
`get_blocked_tasks`, `get_team_workload`, `get_upcoming_deadlines`, `create_task`,
`update_task`, `suggest_priorities`, `generate_project_report`. Each has a Pydantic input
model, a structured output, workspace permission checks and error handling.
`create_task` and `update_task` are consequential: the agent only proposes them.

Untrusted data: project descriptions, task text and comments are inserted in the prompt
inside `<untrusted_data>` blocks, and the system prompt states that they are data only.

LLM modes: `LLM_MODE=auto` uses Gemini when `GEMINI_API_KEY` is set. Without a key the
graph runs in `offline` mode: deterministic intent classification, tool selection and
templated summaries built only from tool results and risk findings. If an LLM call
fails at runtime, the run falls back to the same rule-based logic, is recorded as
`offline_fallback`, and the UI shows a warning. Offline runs are flagged in
`agent_runs.mode` and in the UI, so they are never presented as LLM output.

### Every-path honesty (Phase 2A-2)

The rule is: never guess silently on ANY path (`llm`, `offline_fallback`, `offline`,
`action`). A default is allowed; a silent default is not.

* **Offline/basic planner:** deterministically extracts unique project and member
  names (casefold) from the message and passes them as `project_name` /
  `assignee_name` only when the chosen tool's schema supports that filter. Every
  basic-mode answer ends with a **Basic mode note** that states: the AI planner was
  unavailable or basic mode was used; the project scope used and whether it was
  named, taken from the conversation, the only project, or auto-selected (the active
  project with the nearest deadline); any stated member/project name that could not
  be applied (unknown, ambiguous or unsupported by the chosen tool); and that other
  qualifiers (priority, status, dates) may not be reflected.
* **Action path:** `ACTION_SYSTEM` requires the model to copy every stated assignee
  name verbatim, even when it matches no member. In code, an unknown assignee ends
  with an honest message naming it and the workspace members, and an ambiguous name
  lists the candidates. In both cases no proposal is created.
* **Assignee filters:** `get_overdue_tasks` and `get_blocked_tasks` accept
  `assignee_name` (resolved by `resolve_arguments`) and `assignee_id`, and apply the
  filter in the workspace-scoped query. `get_project_tasks` also supports them.
* **Observability:** `agent_runs.plan` stores the pre-resolution `calls`, the
  resolution outcome (status, message, unresolved, `resolved_calls`), and the
  `fallback_reason`, all exposed by the run API; `plan` and `resolution` events also
  carry the plan calls and resolution outcome.

### Grounding validator (Phase 1a)

The grounding validator checks LLM prose before it is streamed, stored as the run's
`final_response`, or returned in the `done` event. It does not change the approval or
write path. The code is in `app/agents/grounding.py` and is made of pure functions.

**Evidence corpus per run.** For each run the validator serializes three sources:
all tool results (`tool_results`), the deterministic risk findings (`risk_findings`)
and the proposal payloads (`proposed_actions`). JSON serialization uses string
fallbacks for dates, so the corpus is a plain data tree.

**Allowed sets.** The validator derives these sets from the corpus:

* **Numbers:** numeric leaf values in the corpus, the length of every list in the
  corpus, plus system constants (`PROPOSAL_TTL_HOURS`, today's date and the default
  7-day deadline window when a deadline tool ran). Numeric comparison keeps int/float
  equivalence (48 == 48.0). Dates are handled as dates, not as standalone numbers.
* **Provenance categories for text.** Evidence strings are classified by who wrote
  them. Only code-written text can contribute numbers from strings:
  1. **Code-written:** deterministic text produced by the rules engine. Numbers are
     admitted only by location: inside any `findings[]` entry (`title`, `evidence[]`,
     `recommended_next_step`) or in the `deterministic_summary` field. Date-like
     tokens (`YYYY-MM-DD`) are stripped before numbers are extracted, so date digits
     cannot ground a count.
  2. **User-written:** task and project titles, descriptions, comments and names.
     They never contribute numbers. Matching is by structure, not by bare key name:
     `title` under `tasks` or `upcoming_deadlines` is user-written and is rejected,
     even though `title` inside a finding is code-written.
  3. **Identifiers and timestamps:** UUIDs, ids, `*_at` fields and date strings never
     contribute numbers, so their digits cannot accidentally ground a claim.
  4. **AI-generated:** the AI risk summary (`risk_assessment.summary`,
     `ai_generated=true`) never contributes numbers. Grounding against it would let
     the model check its own homework.
  Everything else stays default-deny.
* **Names and titles:** member names, project names and task titles found in the
  corpus (`name`, `title`, `assignee`, `project_name` and related fields, plus quoted
  titles inside finding evidence).
* **Dates:** every date in the corpus. Dates are normalized by calendar day, so
  "December 29" matches `2026-12-29` when the year is omitted. A date with an explicit
  year must match the full date.

**What the check extracts from the prose.** After the LLM composes the complete
answer, the validator extracts every number, every date (ISO and month-name forms) and
every quoted name/title from the prose. Each one must be in an allowed set. Quoted
spans that are only a date or a number are checked as dates or numbers. Matching of
names and titles is exact after case and whitespace normalization.

**Decision (fail-closed):**

| Condition | Result |
|---|---|
| All extracted numbers, dates and quoted names/titles are allowed | Keep the prose verbatim; `agent_runs.grounding = passed` |
| Any claim is missing from the evidence | Discard the prose; use the deterministic offline template; `grounding = fallback` |
| Offline mode (no LLM, or `offline_fallback` template) | Skip validation; keep the template unchanged; `grounding = offline` |
| Deterministic template paths (pending proposal, approval outcome, execution) | `grounding = offline` |

The decision is stored in `agent_runs.grounding` and returned on the run API. The
discarded prose is not streamed to the client and is not stored.

**Failure caveat.** If any tool result has `ok=false` or empty `data`, the system
appends a generated note that names those tools (for example
`get_overdue_tasks (failed)` or `get_upcoming_deadlines (no data)`). A result counts
as `no data` when `data` is empty or contains no records: every list is empty and
every number is zero. This catches empty envelopes such as
`{"tasks": [], "total": 0}` for a project with no tasks. The note is added to the
final answer regardless of what the model text says, and is not part of the validated
model prose.

**Why fail-closed.** A prose answer is accepted whole or not at all. One unsupported
number, date or quoted name means the entire paragraph is untrusted, because model
prose can mix correct facts with invented ones. There is no partial acceptance and no
attempt to edit the model text. The fallback template is deterministic and built only
from tool results and risk findings, so it cannot invent facts. Unknown is treated as
unsupported.

**LLM seam.** `llm.set_chat_model()` injects a chat model and `llm.reset_chat_model()`
removes it. The injected model bypasses `GEMINI_API_KEY` and `LLM_MODE`. Tests and
Phase 1b replay evals use this seam to run the LLM path without a provider key.

## 5. Security

* JWT HS256 access tokens (bcrypt password hashes). Secrets only in backend env.
* Membership check on every route; project/task queries always filter by workspace.
* Agent scope invariant (Phase 2A): the model chooses filters, never scope. Workspace
  and user scope for every read tool come from the authenticated session (ToolContext
  built from state). Model-supplied `workspace_id` / `user_id` arguments are stripped
  and ignored. Project and member names resolve to ids only inside the session
  workspace; a name from another workspace never resolves. `me` resolves to the
  session user. Unresolved or ambiguous references and invalid arguments end the run
  with an honest message and no tool run: never a silent default and never a wider
  query than the user asked for. The same rule applies to the basic/fallback planner
  (disclosure note on every answer) and to the action path (unknown or ambiguous
  assignee means no proposal).
* Input validation with Pydantic on all bodies and query parameters.
* Rate limit: `/api/ai/chat` and `/api/ai/proposals/*` limited per user (sliding window).
* Proposal lifecycle: pending -> approved -> executed, or rejected / expired / failed / stale.
  Approve is idempotent and refuses expired, stale, rejected or already executed proposals.
* Audit log for project/task mutations, agent executions and approval decisions.
* Structured JSON logs; agent execution logs in `agent_runs`.

## 6. Architectural risks and mitigations

| Risk | Mitigation |
|---|---|
| LLM hallucinated project facts | Tools return real DB rows; prompts restrict the model to tool output; offline mode uses templates only |
| Prompt injection in descriptions/comments | Untrusted data blocks + system rules + no direct DB access from the LLM |
| Double execution of approved actions | Row lock (`SELECT ... FOR UPDATE`), status check, unique idempotency key |
| Cross-workspace data leak | Every query filters workspace_id from verified membership; checkpointer thread per user/workspace |
| Postgres checkpointer availability | Falls back to in-memory checkpointer if setup fails (logged, not silent in tests) |
| Long-running daily analysis | APScheduler in-process job with a DB advisory lock; can move to a worker process |
| Supabase compatibility | Auth is JWT-based and DB is standard PostgreSQL: point `DATABASE_URL` at Supabase and set `AUTH_MODE=supabase` to verify Supabase JWTs |

## 7. Testing and evaluation

* Backend test suite (`backend/tests/`): pytest tests against PostgreSQL covering auth,
  projects/tasks/dependencies/comments, workspace isolation, agent tools, the LangGraph
  approval flow (approve, reject, duplicate approve, expiry, failed execution, prompt
  injection), monitoring, the grounding validator and Phase 2A tool-argument
  resolution. The grounding and argument-resolution tests use pure functions and the
  `llm.set_chat_model()` seam, so they need no API key.
* Agent evaluation benchmark (`backend/app/evals/run_eval.py`): 32 end-to-end scenarios
  (information, analytical, report, create/update actions, safety, and 5 LLM-only
  reference-resolution / filtered-overdue scenarios) that run through the HTTP API on a
  fresh workspace and check tool selection, tool execution, argument resolution,
  factual correctness (including every listed overdue row), unsupported claims,
  approval workflow correctness and response quality. Results and metric definitions
  are in `docs/EVALUATION.md`. 27 scenarios run in offline mode; LLM mode replays all
  32 from cassettes (recorded with `--record` on one pinned `EVAL_TODAY`) and needs no
  API key. General-intent turns (greetings, capability questions) are exempt from the
  length and Markdown-structure parts of the response-quality heuristic.
* Fallback honesty is tested through the LLM seam (provider error forced on the
  planning call): the test asserts the disclosure note, the named project scope, the
  applied name filters, and that no wider result is returned.

## 8. Milestones

1. Docs, repository structure, environment files. (this milestone)
2. Backend core: settings, database, models, Alembic migration, error handling, auth.
3. Project, task, dependency, comment, activity, dashboard APIs.
4. Risk engine, monitoring scheduler, reports.
5. LangGraph agent, tools, proposals, approval, SSE chat.
6. Backend tests + agent evaluation benchmark (31 scenarios, see `docs/EVALUATION.md`).
7. Frontend shell, design system, auth pages.
8. Dashboard, Projects, Project detail, Kanban, My Tasks, Activity, Reports, Settings.
9. AI Command Center with streaming, timeline, proposal cards.
10. Integration run, build check, README and deployment config.
