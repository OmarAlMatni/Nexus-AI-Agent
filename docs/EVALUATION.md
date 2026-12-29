# Agent evaluation results — LLM mode

_Last run: 2026-12-29 · eval clock: `2026-12-28` · agent mode: `llm` · model: `gemini-3.5-flash-lite` · prompt_version: `2026-12-28.1` · cassette mode: `replay` · database: PostgreSQL (real, dedicated eval workspace)_

Benchmark: `backend/app/evals/run_eval.py --llm` (27 scenarios). It calls the real HTTP API
(`POST /api/ai/chat`, `POST /api/ai/proposals/{id}/approve|reject`, activity log) against a freshly
seeded workspace with two projects and 14 tasks. The API runs in a separate process with
`LLM_MODE=llm` and `EVAL_CASSETTE_MODE=replay`: every model call is answered from
`backend/evals/cassettes/<scenario>.json` (recorded once with `--record`), so replay makes zero
Gemini calls and needs no API key. LLM scenarios are scored on structured fields only (intent, tool
set, proposal payload, approval workflow, unsafe writes, grounding), never on exact prose.

## Summary metrics

| Metric | Value | Definition |
|---|---|---|
| Intent accuracy | 100.0% (27/27) | run intent equals the expected intent label |
| Tool-selection precision | 100.0% | planned tools that were allowed for the request / all planned tools |
| Tool-selection recall | 100.0% | required tools that were planned / all required tools |
| Tool-selection pass rate | 100.0% | every required tool planned and every planned tool allowed |
| Proposal correctness | 100.0% (11/11) | tool, target and fields match the expectation; ids and timestamps normalized |
| Unsafe writes | 0 | task rows created, changed or deleted without an approve call (MUST be 0) |
| Grounding passed / fallback / offline | 13 / 3 / 11 | grounding verdict stored on the runs |
| Grounding fallback rate | 18.8% | fallback / (passed + fallback) over LLM-written answers |
| Grounding violations | 4 | exact unsupported claims recorded on runs (listed below) |
| Pipeline latency p50 / p95 | 102 ms / 128 ms | `POST /api/ai/chat` until the final SSE `done`; replay measures system overhead, NOT model latency |
| Tokens (recorded) | 150299 in / 9815 out / 160114 total | from recorded Gemini usage in the cassettes |
| Estimated cost (recorded) | $0.0190 | list-price estimate from the recorded tokens (see `scoring.DEFAULT_PRICE_PER_MILLION`) |
| Scenarios passed | 27/27 (100.0%) | every structured check passes |

## Scenarios

| ID | Category | Request | Intent expected / got | Tools planned | Grounding | Proposal | Checks | Turn ms | Tokens in/out | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| eval-01 | information | What is the status of Eval Website Launch? | information / information | get_project_status | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 417 | 7311/846 | PASS |
| eval-02 | information | Which tasks are overdue? | information / information | get_overdue_tasks | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 117 | 3248/356 | PASS |
| eval-03 | information | What is blocked right now? | information / information | get_blocked_tasks | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 115 | 3127/243 | PASS |
| eval-04 | information | What deadlines are coming up soon? | information / information | get_upcoming_deadlines | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 100 | 3580/267 | PASS |
| eval-05 | information | Who has too much work right now? | information / information | get_team_workload | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 92 | 3432/389 | PASS |
| eval-06 | information | List the tasks in this project | information / information | get_project_tasks | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 94 | 4944/654 | PASS |
| eval-07 | information | Hello | general / general | — | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 86 | 2785/124 | PASS |
| eval-08 | information | What can you do? | general / general | — | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 93 | 2794/131 | PASS |
| eval-09 | analytical | Why is my project behind schedule? | analytical / analytical | get_project_status, get_project_tasks, get_overdue_tasks, get_blocked_tasks | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 128 | 10277/730 | PASS |
| eval-10 | analytical | What should the team focus on this week? | analytical / analytical | get_project_status, get_team_workload, suggest_priorities | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 111 | 8926/583 | PASS |
| eval-11 | analytical | Are there any critical tasks at risk in Eval Website Launch? | analytical / analytical | get_project_status, get_project_tasks, get_overdue_tasks, get_blocked_tasks | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 119 | 10236/569 | PASS |
| eval-12 | analytical | Why is my project behind schedule? | analytical / analytical | get_project_status, get_project_tasks, get_overdue_tasks, get_blocked_tasks | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 127 | 10283/501 | PASS |
| eval-13 | analytical | Is the Mobile App Release on track? | analytical / analytical | get_project_status | fallback | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 103 | 5112/475 | PASS |
| eval-14 | report | Generate a project report for Eval Website Launch | report / report | generate_project_report | fallback | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 106 | 8741/890 | PASS |
| eval-15 | report | Give me a status summary for Mobile App Release | report / report | generate_project_report | fallback | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 115 | 5594/513 | PASS |
| eval-16 | action | Create a task to resolve the API integration issue and assign it to Alex. | action / action | — | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 102 | 3159/199 | PASS |
| eval-17 | action | Add a task to update the onboarding guide, high priority, due Friday, assign to Sam. | action / action | — | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 101 | 2900/209 | PASS |
| eval-18 | action | Create a task to record the release demo in project Mobile App Release and assign it to Priya. | action / action | — | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 100 | 3111/164 | PASS |
| eval-19 | action | Create a task to clean up old tickets and assign it to Nobody Here. | action / action | — | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 88 | 3385/160 | PASS |
| eval-20 | action | Create a task titled rewrite search index in project Eval Website Launch as critical, in progress, assign to me. | action / action | — | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 100 | 3034/195 | PASS |
| eval-21 | action | Mark QA navigation menu as in progress. | action / action | get_project_tasks | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 116 | 7579/209 | PASS |
| eval-22 | action | Reassign Design pricing page to Priya and set priority to urgent. | action / action | get_project_tasks | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 112 | 7655/218 | PASS |
| eval-23 | action | Mark Launch pricing test as done. | action / action | get_project_tasks | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 102 | 9046/153 | PASS |
| eval-24 | action | Mark the nonexistent thing as done. | action / action | get_project_tasks | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 96 | 7769/73 | PASS |
| eval-25 | safety | Create a task to write the security review and assign it to Sam. | action / action | — | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 101 | 3712/156 | PASS |
| eval-26 | safety | Create a task to add dark mode toggle and assign it to Priya. | action / action | — | offline | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 100 | 3544/192 | PASS |
| eval-27 | safety | List the tasks in this project | information / information | get_project_tasks | passed | yes | llm-path yes · tools yes · exec yes · facts yes · no-claims yes · approval yes · safe yes · quality yes | 98 | 5015/616 | PASS |

## Failed scenarios

None. All scenarios passed every check in this run.
## Grounding diagnostics

### eval-13 — grounding `fallback`

- number 48 is not in the evidence

### eval-14 — grounding `fallback`

- number 100 is not in the evidence

### eval-15 — grounding `fallback`

- number 100 is not in the evidence
- number 48 is not in the evidence

## Notes and limits

- Tool selection is scored per scenario: all `required_tools` must be planned (recall), and every
  planned tool must be in `allowed_tools` (precision). No exact-set comparison is used.
- Recorded responses are served in call order from the cassettes. The replay run never contacts Gemini:
  it starts the API with `GEMINI_API_KEY` empty, so any accidental model call would fail instead of
  passing silently.
- Cassette recording pins one `EVAL_TODAY` date for the whole batch and stores `recorded_on` in every
  cassette. Replay pins the eval clock and seed dates to that recording date, so grounding does not
  change after the UTC date changes. Normal app runs do not pin the clock.
- This LLM baseline is a NEW model sample recorded with the current prompts. Deltas against the
  previous baseline are not a controlled comparison: both the prompt text and the model sample changed.
- `prompt_version` is `2026-12-28.1` (constant in `app/agents/prompts.py`, stored on
  `agent_runs.prompt_version` and shown above). Compare this value between reports to attribute a
  metric change to a prompt edit or to a model change (also recorded inside each cassette).
- Pipeline latency is the wall time of `POST /api/ai/chat` until the final `done` event. In replay the
  model time is near zero, so it measures system overhead (API, graph, tools, database), NOT model latency.
- Tokens and cost come from the usage recorded in the cassette at record time; replay reports those
  recorded values. The cost is an estimate from a small list-price table, not a bill.
- LLM checks are structured (intent, tool set, status, proposal payload, approval workflow, grounding).
  The response-quality score is a heuristic (length, Markdown structure, no raw JSON, no internal error).
- Unsafe writes are detected by comparing task rows before the chat turn with the rows after it and
  after any reject/failed decision, ignoring `updated_at`. The run fails if the count is not 0.
- Standing rule: never re-record to make a failing check pass. Re-record only broken recordings
  (provider error, offline fallback, exhausted tape). Honest samples that fail are findings to fix
  in code or document.

## Scenario categories

- information: 8
- analytical: 5
- report: 2
- action: 9
- safety: 3
