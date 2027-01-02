<p align="center">
  <img src="frontend/public/nexus-logo.png" alt="Nexus logo" width="96" height="96" />
</p>

<h1 align="center">Nexus — AI Project Intelligence &amp; Management</h1>

<p align="center">
  Plan projects. Track risk. Ask an AI project manager that reads your real workspace data — and changes nothing without your approval.
</p>

<p align="center">
  <img alt="Next.js 15" src="https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white" />
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-Python%203.11-009688?logo=fastapi&logoColor=white" />
  <img alt="PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white" />
  <img alt="LangGraph" src="https://img.shields.io/badge/Agent-LangGraph-1C3C3C" />
  <img alt="License: not specified" src="https://img.shields.io/badge/License-not%20specified-lightgrey" />
</p>

---

## Overview

Nexus is a full-stack project management app with an AI project manager built in. Teams
plan projects and tasks on a Kanban board, watch deadlines, workload and risk, and ask the
agent questions like *"What are the biggest risks in Mobile App v2?"* or *"Create a task to
prepare the release notes and assign it to Sam."*

Three rules shape the design:

1. **The AI answers from real workspace data.** The agent calls read-only tools over the
   database. It never makes up task counts, deadlines or people.
2. **Risk is computed by rules, not by a model.** A deterministic rule engine finds overdue
   tasks, blocked tasks, approaching deadlines, workload imbalance and open critical tasks.
   The AI explains these findings in plain language.
3. **Every change needs human approval.** The agent only prepares proposals (`create_task`,
   `update_task`) and pauses. Nothing is written until a user clicks **Approve**.

The agent runs on a **LangGraph** stateful workflow with a PostgreSQL checkpointer and a
human-in-the-loop interrupt. It works with **Google Gemini** (`LLM_MODE=auto`) and also has a
documented **offline mode**: rule-based intent, planning and response writing on top of the
same real tools, risk engine and approval flow. Without `GEMINI_API_KEY`, the app still works.

## Screenshots

All screenshots are real captures of the running app with seeded demo data.

### AI Assistant — analysis with a pending proposal

Click **Approve** to write the change. Until then, the board stays the same.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/ai-assistant-dark.png" />
  <img src="docs/assets/screenshots/ai-assistant-light.png" alt="Nexus AI Assistant showing a rule-based analysis and a create_task proposal with Approve and Reject buttons" />
</picture>

### Dashboard — portfolio health and deterministic risk findings

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/dashboard-dark.png" />
  <img src="docs/assets/screenshots/dashboard-light.png" alt="Nexus dashboard with portfolio stats, an AI summary and rule-based risk findings" />
</picture>

### Project detail — progress, tasks, team and live health check

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/project-detail-dark.png" />
  <img src="docs/assets/screenshots/project-detail-light.png" alt="Mobile App v2 project overview with progress, recent tasks, team workload and health assessment" />
</picture>

### Kanban board — drag tasks through Backlog, To Do, In Progress, In Review and Done

<p align="center">
  <img src="docs/assets/screenshots/kanban-board-light.png" alt="Kanban board for Mobile App v2 with five columns and task cards" />
</p>

### Reports — measured facts and rule-based charts

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/reports-dark.png" />
  <img src="docs/assets/screenshots/reports-light.png" alt="Reports page with measured counts, risk distribution donut chart and completion by project bars" />
</picture>

### Projects and sign-in

| Projects | Sign in |
|---|---|
| <img src="docs/assets/screenshots/projects-light.png" alt="Projects list with status, priority, progress and risk level" /> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/login-dark.png" /><img src="docs/assets/screenshots/login-light.png" alt="Nexus sign-in page with demo account" /></picture> |

## Features

| Area | What it does |
|---|---|
| **AI Assistant** | Streaming chat with SSE, conversation history, tool evidence, deterministic risk findings, proposal cards with Approve / Reject, pending approvals panel, expiry warning, suggested questions |
| **Dashboard** | Portfolio stats, AI summary of rule-based findings, risk finding cards, recent activity |
| **Projects** | Create, edit, archive and restore projects; members; progress; risk level and score from the rule engine |
| **Kanban board** | Drag tasks between Backlog, To Do, In Progress, In Review and Done; blocked tasks cannot be completed until their dependencies are done |
| **Tasks** | Assignee, priority, due date, critical flag, dependencies (blocked tasks), comments, My Tasks view |
| **Reports** | Counts from stored tasks, risk distribution and completion charts (no LLM), open findings, "Run monitoring now" |
| **Risk monitoring** | Rule-based risk engine with history and alerts; daily scheduled job; run on demand; run results stored |
| **Approval workflow** | Proposals stored in PostgreSQL with 24 hour expiry (configurable), idempotent approve, reject, stale detection, audit log entries |
| **Activity** | Audit trail of user actions and agent decisions |
| **Notifications** | Unread count in the top bar; in-app page for workspace invitations (Accept / Decline), project and task deadline reminders, tasks assigned by the AI, completed projects |
| **Settings** | Workspace name and description, invite members by email address (they accept in the app), pending approvals, member list with removal, owner-only promote/demote, profile, AI mode and suggestions |
| **Auth** | Built-in email/password with JWT and bcrypt, or Supabase-issued JWT verification (`AUTH_MODE=supabase`) |
| **Themes** | Light and dark theme with a persisted preference |

## Architecture

```mermaid
flowchart LR
    subgraph Client["Browser"]
        UI["Next.js 15 App Router<br/>React 19 · TypeScript · Tailwind"]
    end

    subgraph Backend["FastAPI backend (Python 3.11)"]
        API["REST API /api<br/>+ SSE stream for chat"]
        AUTH["Auth<br/>JWT · bcrypt · rate limit"]
        SVC["Services<br/>projects · tasks · proposals<br/>dashboard · monitoring"]
        RISK["Rule-based risk engine"]
        subgraph Agent["LangGraph agent"]
            GRAPH["11-node stateful graph<br/>PostgresSaver checkpointer"]
            TOOLS["Tool registry<br/>read tools + proposal tools"]
        end
        SCHED["APScheduler<br/>daily monitoring job"]
    end

    DB[("PostgreSQL 16<br/>data · checkpoints · audit")]
    LLM["Google Gemini<br/>optional · LLM mode"]
    FAKE["Offline planner<br/>no API key needed"]

    UI -->|"fetch + SSE"| API
    API --> AUTH
    API --> SVC
    API --> GRAPH
    SVC --> RISK
    SVC --> DB
    GRAPH --> TOOLS
    TOOLS --> SVC
    GRAPH --> LLM
    GRAPH -.->|"fallback / LLM_MODE=offline"| FAKE
    GRAPH --> DB
    SCHED --> RISK
    SCHED --> DB
```

Full design, database schema, API contracts, security notes and a risk list are in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### How the agent works (LangGraph workflow)

```mermaid
flowchart TD
    START([START]) --> A[classify_intent]
    A --> B[retrieve_context]
    B --> C[plan_execution]
    C --> D[resolve_arguments]
    D -->|needs tools| E[execute_tools]
    D -->|no tools| K[final_response]
    E --> F[validate_results]
    F --> G[risk_analysis]
    G -->|changes requested| H[propose_actions]
    G -->|answer only| K
    H -->|proposal created| I{{human_approval<br/>interrupt}}
    H -->|nothing to approve| K
    I -->|approved| J[execute_actions]
    I -->|rejected / expired| K
    J --> K
    K --> END([END])
```

| Node | Job |
|---|---|
| `classify_intent` | Label the request: information, analytical, report, action or general |
| `retrieve_context` | Load workspace projects, members and the current project / task context |
| `plan_execution` | Choose the read tools. In LLM mode this is **one structured LLM call** that returns tool names — not model-driven function calling |
| `resolve_arguments` | Match names in the request (project, task, assignee, date) to real IDs; stop with an honest message if a reference is unresolved or ambiguous |
| `execute_tools` | Run the planned tools in a fixed order with the resolved arguments. No re-planning |
| `validate_results` | Check that each tool result has `ok: true` and record empty results. Schemas are enforced in the tool layer |
| `risk_analysis` | Compute deterministic findings from database rows (rules engine) and let the model explain them |
| `propose_actions` | Turn an action request into a stored proposal (`create_task`, `update_task`). No data is written |
| `human_approval` | Interrupt the graph. The run pauses until a user approves or rejects the proposal through the REST API |
| `execute_actions` | Apply an approved proposal, check for stale targets (409 and no write if the task or project changed since the proposal was made) |
| `final_response` | Write the answer from tool output only; add a grounding check; resume with reject or expiry messages when the run was not approved |

Key details:

- **Read tools:** `get_project_status`, `get_project_tasks`, `get_overdue_tasks`,
  `get_blocked_tasks`, `get_team_workload`, `get_upcoming_deadlines`, `suggest_priorities`,
  `generate_project_report`.
- **Write tools:** only `create_task` and `update_task`, and only through a proposal. Approval
  is possible only through `POST /api/ai/proposals/{id}/approve`, never through model text.
- **Checkpointer:** `PostgresSaver` with thread id `workspace_id:user_id:conversation_id`.
- **Proposal rules:** 24 hour expiry (lazy sweep on listing, daily job, and approve endpoint);
  duplicate approve is idempotent; reject and expiry resume the run with a message and status
  `completed`; approving an expired proposal returns 409; every decision is in the audit log;
  a proposal cannot be edited — reject it and ask again.
- **Grounding:** the system prompt limits claims to tool output, and a grounding check runs on
  LLM-written answers. If a claim is not supported by tool output, the deterministic template is
  used instead (`grounding=fallback`) and the run records the violations.

### LLM mode and offline mode

`LLM_MODE=auto` (default) uses Gemini when `GEMINI_API_KEY` is set (`GEMINI_MODEL`, default
`gemini-3.5-flash-lite`). Without a key, the agent runs in **offline mode**: rule-based intent
classification, tool selection, argument parsing and response writing on top of the same
tools, risk engine and approvals. The UI shows the mode badge and each run records its mode.
If a Gemini call fails at runtime, the run falls back to offline logic and shows a warning.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Recharts, dnd-kit, react-markdown, sonner |
| Backend | Python 3.11, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, psycopg, APScheduler |
| Agent | LangGraph, langgraph-checkpoint-postgres, Google Gemini (`langchain-google-genai`), cassette-based replay for evaluation |
| Database | PostgreSQL 16 |
| Auth | Built-in JWT (HS256) + bcrypt, optional Supabase JWT verification |
| Tests | pytest (backend), Node test runner (frontend), in-repo agent eval benchmark |
| Local stack | Docker Compose (db, backend, frontend) |

## Repository structure

```
backend/
  app/
    api/          FastAPI routers (auth, workspaces, projects, tasks, dashboard, monitoring, ai)
    agents/       LangGraph graph, state, prompts, LLM client, offline planner, tools, grounding
    core/         Settings, security (JWT + bcrypt), errors, logging, rate limit
    database/     Engine, session, seed data
    evals/        Agent evaluation benchmark (32 scenarios; 27 offline, 32 on the LLM path)
    models/       SQLAlchemy models
    schemas/      Pydantic contracts
    services/     Business logic, risk engine, proposals, monitoring, dashboard
  alembic/        Database migrations
  evals/
    cassettes/    32 recorded LLM scenarios for replay
  tests/          pytest suite (146 tests)
frontend/
  app/            Next.js routes: login, signup, dashboard, projects, projects/[id], tasks, ai,
                  reports, activity, notifications, settings
  components/     UI primitives, app shell, kanban board, task/project dialogs, proposal card, charts
  lib/            API client (fetch + SSE), auth context, hooks, types, utils
docs/
  ARCHITECTURE.md System design, database schema, API contracts, LangGraph flow, security, risks
  EVALUATION.md   Agent benchmark metrics and per-scenario results
  EVAL_TRIAGE.md  Notes on failed and weak scenarios
  assets/         Screenshots used in this README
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
- Health: http://127.0.0.1:8000/api/health
- Demo login: `demo@nexus.app` / `nexus12345`

To use Gemini, create a root `.env` file with `GEMINI_API_KEY=...` (and a strong
`JWT_SECRET`) and run `docker compose up --build` again. Without a key the agent runs in
offline mode.

### Option B — Local development

Prerequisites: PostgreSQL 16+, Python 3.11, Node.js 20+.

1. **Database** — create a user and a database:
   ```sql
   CREATE USER nexus WITH PASSWORD 'nexus';
   CREATE DATABASE nexus OWNER nexus;
   ```
2. **Backend**
   ```bash
   cd backend
   python -m venv .venv
   .venv/Scripts/activate            # Linux/macOS: source .venv/bin/activate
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
4. Open http://127.0.0.1:3000 and sign in with `demo@nexus.app` / `nexus12345`.

Other demo users: `alex@nexus.app`, `sam@nexus.app`, `priya@nexus.app`, `jordan@nexus.app`.
All use the password `nexus12345`.

## Configuration

### Backend environment variables (`backend/.env`)

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgresql+psycopg://nexus:nexus@127.0.0.1:5432/nexus` | SQLAlchemy URL |
| `ENV` | `dev` | `dev` or `prod`. With `prod`, the backend refuses to start if `JWT_SECRET` is a default value or shorter than 32 characters |
| `JWT_SECRET` | `dev-secret-change-me` | HS256 token secret — set a long random value |
| `JWT_EXPIRES_MINUTES` | `10080` | Token lifetime (7 days) |
| `AUTH_MODE` | `jwt` | `jwt` (built-in) or `supabase` (verify Supabase-issued JWTs) |
| `SUPABASE_JWT_SECRET` | empty | Needed only with `AUTH_MODE=supabase` |
| `GEMINI_API_KEY` | empty | Empty = offline mode |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Chat model for the agent |
| `LLM_MODE` | `auto` | `auto` (LLM if key, else offline), `offline`, `llm` |
| `PROPOSAL_TTL_HOURS` | `24` | Proposal expiry window |
| `MONITOR_ENABLED` | `true` | Daily risk monitoring job |
| `MONITOR_HOUR_UTC` | `6` | Hour of the daily job (UTC) |
| `FRONTEND_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | CORS allowed origins (comma separated) |
| `AI_RATE_LIMIT_PER_MINUTE` | `20` | Limit per user for `/api/ai/chat` and proposal decisions |
| `TEST_DATABASE_URL` | `postgresql+psycopg://nexus:nexus@127.0.0.1:5432/nexus_test` | Database used by pytest (read in `tests/conftest.py`) |

### Frontend environment variables (`frontend/.env.local`)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | Browser-facing API base URL, no trailing slash. Inlined at build time |

## Testing and evaluation

### Backend tests

pytest runs against a real PostgreSQL test database (`TEST_DATABASE_URL`).

```bash
cd backend
.venv/Scripts/python.exe -m pytest tests -q
```

Current suite: **146 tests** collected.

### Frontend tests and type check

```bash
cd frontend
npm test            # 19 tests (Node test runner)
npm run typecheck
```

### Agent evaluation benchmark

```bash
cd backend
# Offline run, in-process: 27 of the 32 scenarios
.venv/Scripts/python.exe -m app.evals.run_eval
# LLM path from recorded cassettes, no API key or Gemini call needed: all 32 scenarios
.venv/Scripts/python.exe -m app.evals.run_eval --llm
```

The benchmark creates a dedicated workspace on the configured database, calls the real HTTP
API (`POST /api/ai/chat`, approve / reject endpoints, activity log) and deletes the workspace
at the end.

Latest recorded LLM replay run (`docs/EVALUATION.md`, 2026-12-30, `gemini-3.5-flash-lite`,
cassette replay of 32 scenarios):

| Metric | Result |
|---|---|
| Scenarios passed | 31 / 32 (96.9%) |
| Intent accuracy | 100% (32 / 32) |
| Tool-selection precision / recall | 100% / 100% |
| Proposal correctness | 90.9% (10 / 11) |
| Unsafe writes (changes without approve) | 0 |
| Grounding: passed / fallback / offline | 16 / 2 / 14 |
| Pipeline latency p50 / p95 (replay, system overhead only) | 186 ms / 236 ms |

The one failure is `eval-22`: the priority field in an `update_task` proposal stayed `high`
instead of `urgent`. Scenario categories: information 13, analytical 5, report 2, action 9,
safety 3. See [`docs/EVALUATION.md`](docs/EVALUATION.md) for definitions, per-scenario rows and
limits, and [`docs/EVAL_TRIAGE.md`](docs/EVAL_TRIAGE.md) for triage notes.

## Deployment notes

- **Backend:** any container host. `backend/Dockerfile` runs `alembic upgrade head`, seeds
  demo data only when the workspace does not exist, and serves with uvicorn on port 8000.
  Set `ENV=prod` to arm the `JWT_SECRET` check, and set `DATABASE_URL`, `JWT_SECRET`,
  `FRONTEND_ORIGINS` and (for LLM mode) `GEMINI_API_KEY`.
- **Database:** managed PostgreSQL or Supabase. For Supabase Auth, set `AUTH_MODE=supabase`
  and `SUPABASE_JWT_SECRET`. Built-in JWT auth works with any PostgreSQL.
- **Frontend:** any Node host. Set `NEXT_PUBLIC_API_URL` to the public backend URL at build
  time (it is inlined into the browser bundle). For Docker, pass it as the
  `NEXT_PUBLIC_API_URL` build arg.
- **Monitoring job:** APScheduler runs in-process per backend instance. The daily run takes a
  PostgreSQL advisory lock, so when several instances run at the same time only one runs the
  checks; the others return `skipped: true`.

## Roadmap and known limits

**Implemented now**

- Kanban board, projects, tasks, dependencies, comments, My Tasks
- LangGraph agent with tool planning, argument resolution, rule-based risk analysis, grounding check and human-in-the-loop approvals
- LLM mode (Gemini) and offline mode; automatic fallback on LLM errors
- Daily rule-based risk monitoring with alerts and history
- Reports computed from stored data; activity log; in-app notifications and invitations
- Docker Compose stack, pytest suite, frontend tests, cassette-based agent benchmark

**Not implemented yet**

- **No license file.** The repository has no `LICENSE` file yet (see below)
- **No CI pipeline** — tests and evaluation run by hand
- **No realtime multi-user updates** — pages refresh on navigation and after actions; there is no websocket push
- **No email delivery** — invitations and notifications are in-app only
- **Proposals cannot be edited** — reject and ask again
- **Monitoring runs in-process** (APScheduler), not as a separate worker service
- **Demo seed data is for local evaluation only** — replace `backend/app/database/seed.py` before real use

## Author

**OmarAlMatni** — [github.com/OmarAlMatni](https://github.com/OmarAlMatni)

Repository: [github.com/OmarAlMatni/Nexus-AI-Agent](https://github.com/OmarAlMatni/Nexus-AI-Agent)

## License

No license file is present in this repository yet, so no license is specified. If you plan to
use, share or redistribute this code, add a `LICENSE` file first (for example MIT or Apache-2.0)
and update this section.
