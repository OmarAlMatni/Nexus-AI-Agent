# Nexus — AI Project Intelligence & Management

Nexus is a full-stack AI project management platform. Teams plan projects and tasks on a
Kanban board, watch deadlines, workload and risk, and ask an AI project manager that answers
from real workspace data. The agent computes risk with deterministic rules and never changes
data without human approval.

- **Frontend:** Next.js 15 (App Router), TypeScript, Tailwind CSS, shadcn-style components, Recharts, dnd-kit
- **Backend:** Python 3.11, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, PostgreSQL
- **Agent:** LangGraph stateful workflow, LLM-planned tool selection (or documented offline mode), PostgreSQL checkpointer, human-in-the-loop approvals

## Features

| Area | What it does |
|---|---|
| Dashboard | Portfolio stats, project progress chart, team workload chart, risk alerts, recent activity |
| Projects | Create, edit, archive and restore projects; members; risk level from the rule-based engine |
| Kanban board | Drag tasks between Backlog / To do / In progress / In review / Done; open task detail |
| Tasks | Assignee, priority, due date, critical flag, dependencies (blocked tasks), comments, My Tasks view |
| AI Command Center | Streaming chat, agent activity timeline, tool evidence, deterministic risk findings, proposal cards with Approve / Reject, pending approvals, conversation list |
| Reports | Portfolio totals, risk distribution and completion charts computed from the database, per-project risk table, open findings and a "Run monitoring now" action |
| Activity | Audit trail of user actions and agent decisions |
| Notifications | Bell in the top bar with unread count; page shows workspace invitations (Accept/Decline), project alerts, task and project deadline reminders, tasks assigned by the AI project manager, and completed projects |
| Settings | Workspace name and description, invite members by email (they must accept), pending approvals, accept or decline invitations, member list with removal and owner-only admin promote/demote, profile, AI assistant mode and suggestions |
| Risk monitoring | Deterministic risk engine + history + alerts; daily scheduled job; run on demand |

## Repository structure

```
backend/
  app/
    api/          FastAPI routers (auth, workspaces, projects, tasks, dashboard, monitoring, ai)
    agents/       LangGraph graph, state, prompts, LLM client, offline planner, tools, responder
    core/         Settings, security (JWT + bcrypt), errors, logging, rate limit
    database/     Engine/session, seed data
    evals/        Agent evaluation benchmark (31 scenarios; 27 offline, 31 on the LLM path)
    models/       SQLAlchemy models
    schemas/      Pydantic contracts
    services/     Business logic, risk engine, proposals, monitoring, dashboard
  alembic/        Database migrations
  tests/          pytest suite (76 tests)
frontend/
  app/            Next.js routes: login, signup, dashboard, projects, projects/[id], tasks, ai, reports, activity, settings
  components/     UI primitives, app shell, kanban board, task/project dialogs, proposal card, charts
  lib/            API client (fetch + SSE), auth context, hooks, types, utils
docs/
  ARCHITECTURE.md System design, database schema, API contracts, LangGraph flow, security, risks
  EVALUATION.md   Agent benchmark metrics and per-scenario results
docker-compose.yml
```

## Quick start

### Option A — Docker Compose

```bash
docker compose up --build
```

This starts PostgreSQL, the FastAPI backend (runs migrations and seeds demo data on first
start) and the Next.js frontend.

- App: http://127.0.0.1:3000
- API docs: http://127.0.0.1:8000/api/docs
- Demo login: `demo@nexus.app` / `nexus12345`

To use the real LLM, create a root `.env` file with `GEMINI_API_KEY=...` and run
`docker compose up --build` again. Without a key the agent runs in offline mode.

### Option B — Local development

Prerequisites: PostgreSQL 16+, Python 3.11, Node.js 20+.

1. **Database** — create a database and a user, for example:
   `CREATE USER nexus WITH PASSWORD 'nexus'; CREATE DATABASE nexus OWNER nexus;`
2. **Backend**
   ```bash
   cd backend
   python -m venv .venv
   .venv/Scripts/activate            # Windows; on Linux/macOS: source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env              # set DATABASE_URL, JWT_SECRET, optional GEMINI_API_KEY
   alembic upgrade head
   python -m app.database.seed
   uvicorn app.main:app --host 127.0.0.1 --port 8000
   ```
3. **Frontend** (second terminal)
   ```bash
   cd frontend
   npm install
   cp .env.example .env.local        # NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
   npm run dev
   ```
4. Open http://127.0.0.1:3000 and sign in with `demo@nexus.app` / `nexus12345`
   (other demo users: `alex@nexus.app`, `sam@nexus.app`, `priya@nexus.app`, `jordan@nexus.app`;
   all use password `nexus12345`).

## The agent

Workflow (LangGraph, `backend/app/agents/graph.py`):

```
classify_intent -> retrieve_context -> plan_execution -> execute_tools -> validate_results
-> risk_analysis -> propose_actions -> human_approval (interrupt) -> execute_actions -> final_response
```

- **Read tools:** `get_project_status`, `get_project_tasks`, `get_overdue_tasks`,
  `get_blocked_tasks`, `get_team_workload`, `get_upcoming_deadlines`, `suggest_priorities`,
  `generate_project_report`.
- **Consequential tools:** `create_task`, `update_task`. The agent only creates a proposal.
  Nothing is written until a user clicks **Approve** (`POST /api/ai/proposals/{id}/approve`).
- **Planning (LLM mode):** `plan_execution` makes one structured LLM call that returns a list
  of read tool names. It is not model-driven function calling. The graph runs those tools
  in a fixed order with default arguments and does not re-plan. This gives a predictable
  order and a bounded number of LLM calls.
- **Validation:** `validate_results` only checks that each tool result has `ok` true and
  records empty results. Argument and output schemas are enforced in the tool layer, not
  in this node.
- **Approvals** are stored in PostgreSQL with a 24 hour expiry, are idempotent (a duplicate
  approve does not run twice), can be rejected, and every decision is written to the audit log.
  A proposal cannot be edited; to change it, reject it and ask again. A rejection or an
  expiry resumes the paused run and its message (`compose_rejection_message` or
  `compose_expiry_message`) becomes the run's `final_response`, with run status
  `completed`. Approving an expired proposal returns 409 and executes nothing. Expiry is
  checked by the lazy sweep on proposal listing, by the daily monitoring job, and by the
  approve endpoint before it executes; repeated sweeps do not finalize twice.
  An `update_task` proposal whose target task changed after the proposal was created
  (for example, the task moved to another Kanban column) becomes `stale` at approval
  time: approval returns 409 and writes nothing, and the run is finalized with a
  "please re-propose it" message. A `create_task` proposal becomes `stale` the same way
  when the project is archived or the assignee is no longer a workspace member.
  Approval is only possible through the REST endpoint, never through LLM text.
- **Checkpointer:** `PostgresSaver`, thread id `workspace_id:user_id:conversation_id`.
- **Risk:** the rule engine computes findings (overdue, blocked, approaching deadlines,
  workload imbalance, open critical tasks, milestone risk) from database rows. The agent
  explains these findings. In offline mode the explanation is a deterministic template; with
  an LLM it is model-written text that must only cite tool output. Both are labelled.

### LLM mode and offline mode

`LLM_MODE=auto` (default) uses Google Gemini when `GEMINI_API_KEY` is set (`GEMINI_MODEL`, default
`gemini-3.5-flash-lite`). Without a key, the agent runs in **offline mode**: rule-based intent
classification, tool selection, action parsing and response writing on top of the same real
tools, risk engine and approval workflow. The UI shows an "Offline rule-based mode" badge and
the run records `mode=offline`. If a Gemini call fails at runtime, the run falls back to
offline logic (`offline_fallback`) and shows a warning.

> Add `GEMINI_API_KEY` to `backend/.env` (or the root `.env` for Compose) to enable the LLM.

## Tests and evaluation

```bash
# Backend test suite (140 tests, needs PostgreSQL and TEST_DATABASE_URL, default: nexus_test on 127.0.0.1:5432)
cd backend
.venv/Scripts/python.exe -m pytest tests -q

# Agent evaluation benchmark (27 offline scenarios, 31 in LLM replay mode; writes docs/EVALUATION.md)
.venv/Scripts/python.exe -m app.evals.run_eval

# Frontend type check and production build
cd frontend
npm run typecheck
npm run build
```

The benchmark creates a dedicated workspace on the configured database (`backend/.env`
`DATABASE_URL`), runs the scenarios through the HTTP API and deletes the workspace at the end.
See `docs/EVALUATION.md` for metric definitions and results.

## Environment variables (backend)

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | postgres on 127.0.0.1:5432 | SQLAlchemy URL (`postgresql+psycopg://...`) |
| `ENV` | dev | `dev` or `prod`. `prod` arms the `JWT_SECRET` startup check: the backend refuses to start with the default secret or a secret shorter than 32 characters |
| `JWT_SECRET` | change-me-in-production | HS256 token secret — set a long random value in production |
| `JWT_EXPIRES_MINUTES` | 10080 | Token lifetime (7 days) |
| `AUTH_MODE` | jwt | `jwt` (built-in) or `supabase` (verify Supabase-issued JWTs) |
| `SUPABASE_JWT_SECRET` | — | Required only with `AUTH_MODE=supabase` |
| `GEMINI_API_KEY` | empty | Empty = offline mode |
| `GEMINI_MODEL` | gemini-3.5-flash-lite | Chat model for the agent |
| `LLM_MODE` | auto | `auto` (LLM if key, else offline), `offline`, `llm` |
| `PROPOSAL_TTL_HOURS` | 24 | Approval expiry |
| `MONITOR_ENABLED` | true | Daily risk monitoring job |
| `MONITOR_HOUR_UTC` | 6 | Hour of the daily job |
| `FRONTEND_ORIGINS` | localhost:3000 | CORS allowed origins (comma separated) |
| `AI_RATE_LIMIT_PER_MINUTE` | 20 | Limit per user for `/api/ai/chat` and proposal decisions |
| `TEST_DATABASE_URL` | postgres on 127.0.0.1:5432/nexus_test | Database used by pytest |

Frontend: `NEXT_PUBLIC_API_URL` (browser-facing API base URL, no trailing slash).

## Deployment notes

- **Backend:** any container host (Railway, Render, Fly.io). The `backend/Dockerfile` runs
  `alembic upgrade head`, seeds demo data only when the workspace does not exist, and serves
  with uvicorn on port 8000. Set `ENV=prod` to arm the `JWT_SECRET` check; in `prod` the
  backend refuses to start with the default secret or a secret shorter than 32 characters.
  Set `JWT_SECRET`, `DATABASE_URL` (for example a Supabase
  PostgreSQL connection string with the `postgresql+psycopg://` prefix) and
  `FRONTEND_ORIGINS` to the public frontend URL. Set `GEMINI_API_KEY` for LLM mode.
- **Database:** managed PostgreSQL or Supabase. For Supabase Auth, set `AUTH_MODE=supabase`
  and `SUPABASE_JWT_SECRET`; the built-in JWT auth works against any PostgreSQL.
- **Frontend:** Vercel or any Node host. Set `NEXT_PUBLIC_API_URL` to the public backend URL
  at build time (it is inlined into the browser bundle). For Docker builds pass it as the
  `NEXT_PUBLIC_API_URL` build arg (`docker compose` reads the same variable).
- The in-process APScheduler monitoring job runs per backend instance. The daily run takes a
  PostgreSQL advisory lock, so when several instances run the job at the same time only one
  instance runs the checks; the others skip the run and return `skipped: true`.

## Known limits

- Demo data is seeded only for local evaluation; remove or replace `backend/app/database/seed.py`
  content for real use.
- The "My Tasks" board shows tasks assigned to the signed-in user across workspace projects.
- Realtime multi-user updates are not pushed; pages refresh on navigation and after actions.
- See `docs/ARCHITECTURE.md` for risks and mitigations.
