"""Phase 1a grounding validator tests. No API key or network call is used."""
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.agents import graph as graph_module
from app.agents import grounding, llm, responder, schemas
from app.core.config import settings
from tests.conftest import chat, done_event


def evidence_state() -> dict:
    """Run state with 3 overdue tasks. Dates and counts avoid the digit 7."""
    return {
        "intent": "information",
        "mode": "offline",
        "user_message": "Which tasks are overdue?",
        "context": {},
        "validation": {},
        "risk_assessment": None,
        "risk_findings": [],
        "proposed_actions": [],
        "proposal_errors": [],
        "history": [],
        "memory": [],
        "warnings": [],
        "events": [],
        "tool_results": [
            {
                "tool": "get_overdue_tasks",
                "arguments": {},
                "ok": True,
                "error": None,
                "summary": "3 overdue task(s) found",
                "data": {
                    "scope": "project",
                    "count": 3,
                    "overdue_tasks": [
                        {
                            "title": "Fix checkout on mobile",
                            "due_date": "2026-12-29",
                            "days_overdue": 2,
                            "assignee": "Alex Rivera",
                            "project_name": "Website Redesign",
                        },
                        {
                            "title": "Migrate blog content",
                            "due_date": "2026-12-28",
                            "days_overdue": 1,
                            "assignee": "Sam Chen",
                            "project_name": "Website Redesign",
                        },
                        {
                            "title": "QA navigation",
                            "due_date": "2026-12-26",
                            "days_overdue": 4,
                            "assignee": "Priya Patel",
                            "project_name": "Website Redesign",
                        },
                    ],
                },
            }
        ],
    }


class _FakeStructured:
    def __init__(self, model: "FakeLLM", schema):
        self.model = model
        self.schema = schema

    def invoke(self, messages):
        if self.schema is schemas.IntentDecision:
            return schemas.IntentDecision(intent=self.model.intent, reasoning="fake intent")
        if self.schema is schemas.ExecutionPlan:
            return schemas.ExecutionPlan(tools=list(self.model.tools), needs_risk_analysis=self.model.needs_risk)
        if self.schema is schemas.ActionPlan:
            return schemas.ActionPlan(actions=[])
        raise AssertionError(f"Unexpected schema {self.schema}")


class FakeLLM:
    """Minimal chat model that implements the llm.py seam without an API key."""

    def __init__(self, answer: str, *, intent: str = "information", tools: list[str] | None = None, needs_risk: bool = False):
        self.answer = answer
        self.intent = intent
        self.tools = tools if tools is not None else ["get_overdue_tasks"]
        self.needs_risk = needs_risk

    def with_structured_output(self, schema):
        return _FakeStructured(self, schema)

    def invoke(self, messages):
        return SimpleNamespace(content="Risk summary from the fake model.")

    def stream(self, messages):
        if self.answer:
            yield SimpleNamespace(content=self.answer)


@pytest.fixture()
def fake_model():
    def install(model):
        llm.set_chat_model(model)
        return model

    yield install
    llm.reset_chat_model()


# ------------------------------------------------------------------ allowed sets
def test_allowed_numbers_include_list_lengths_and_system_ttl():
    corpus = grounding.build_evidence_corpus(
        {
            "tool_results": [{"tool": "get_overdue_tasks", "ok": False, "error": "boom", "data": None}],
            "risk_findings": [],
            "proposed_actions": [],
        }
    )
    allowed = grounding.allowed_sets(corpus)
    # tool_results has length 1; the empty lists give 0; TTL comes from settings.
    assert Decimal("1") in allowed.numbers
    assert Decimal("0") in allowed.numbers
    assert Decimal(str(settings.proposal_ttl_hours)) in allowed.numbers


def test_corpus_includes_risk_findings_and_proposal_payloads():
    state = evidence_state()
    state["risk_findings"] = [
        {
            "category": "overdue_tasks",
            "severity": "high",
            "title": "2 overdue tasks",
            "evidence": ["“Fix checkout on mobile” was due 2026-12-29 (2 days ago)"],
            "recommended_next_step": "Re-plan within 48 hours.",
        }
    ]
    state["proposed_actions"] = [
        {
            "id": "p1",
            "tool_name": "create_task",
            "proposed_values": {
                "title": "New launch task",
                "project_name": "Website Redesign",
                "assignee": "Alex Rivera",
                "priority": "high",
                "due_date": "2027-01-05",
            },
            "explanation": "Requested.",
        }
    ]
    corpus = grounding.build_evidence_corpus(state)
    assert corpus["risk_findings"][0]["title"] == "2 overdue tasks"
    assert corpus["proposal_payloads"][0]["proposed_values"]["title"] == "New launch task"
    allowed = grounding.allowed_sets(corpus)
    # "48 hours" is code-generated text inside a finding's recommended_next_step.
    assert Decimal("48") in allowed.numbers
    assert "2027-01-05" in allowed.dates
    assert "new launch task" in allowed.names
    assert "website redesign" in allowed.names
    assert "alex rivera" in allowed.names


# ------------------------------------------------------------------ (a) hallucinated number -> fallback
def test_unsupported_number_falls_back_to_template_without_the_claim():
    state = evidence_state()
    state["mode"] = "llm"
    llm.set_chat_model(FakeLLM("There are 7 overdue tasks in Website Redesign."))
    try:
        result = graph_module.final_response(state)
    finally:
        llm.reset_chat_model()

    assert result["grounding"] == "fallback"
    assert result["mode"] == "llm"
    assert "7" not in result["final_response"]
    assert "Overdue tasks (3)" in result["final_response"]
    assert result["final_response"] == responder.compose_offline_response(state)


def test_api_fallback_is_recorded_on_the_run(client, demo, fake_model):
    assert settings.gemini_api_key == ""
    fake_model(FakeLLM("There are 7 overdue tasks in Website Redesign."))
    h = demo["headers"]
    events = chat(client, h, "Which tasks are overdue?")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "7 overdue" not in done["text"]
    assert "Overdue tasks (2)" in done["text"]
    run = client.get(f"/api/ai/runs/{done['run_id']}", headers=h).json()
    assert run["mode"] == "llm"
    assert run["grounding"] == "fallback"
    assert any("number 7" in violation for violation in run["grounding_violations"])
    assert run["final_response"] == done["text"]


# ------------------------------------------------------------------ (b) grounded prose kept verbatim
def test_grounded_prose_is_kept_verbatim():
    state = evidence_state()
    prose = "There are 3 overdue tasks in Website Redesign. “Fix checkout on mobile” is due December 29."
    assert grounding.validate_prose(prose, state) == []
    status, text = grounding.finalize_llm_response(prose, state)
    assert status == "passed"
    assert text == prose


def test_api_grounded_llm_answer_is_kept_and_recorded(client, demo, fake_model):
    due = demo["tasks"]["checkout"]["due_date"]
    answer = f"There are 2 overdue tasks in Website Redesign. “Fix checkout on mobile” is due {due}."
    fake_model(FakeLLM(answer))
    h = demo["headers"]
    events = chat(client, h, "Which tasks are overdue?")
    done = done_event(events)
    assert done["text"] == answer
    run = client.get(f"/api/ai/runs/{done['run_id']}", headers=h).json()
    assert run["mode"] == "llm"
    assert run["grounding"] == "passed"


def test_hallucinated_quoted_title_falls_back():
    state = evidence_state()
    prose = "The task “Redesign the checkout page” is overdue."
    assert grounding.validate_prose(prose, state)
    status, text = grounding.finalize_llm_response(prose, state)
    assert status == "fallback"
    assert "Redesign the checkout page" not in text


# ------------------------------------------------------------------ (c) date normalization
def test_month_day_matches_iso_date_in_evidence():
    state = evidence_state()
    assert grounding.validate_prose("“Fix checkout on mobile” is due December 29.", state) == []
    assert grounding.validate_prose("Due Dec 29.", state) == []
    assert grounding.validate_prose("Due 29 December.", state) == []
    assert grounding.validate_prose("Due 2026-12-29.", state) == []


def test_unknown_or_wrong_year_date_fails():
    state = evidence_state()
    today = date.today()
    unknown = date(2030, 3, 3)
    if (unknown.month, unknown.day) == (today.month, today.day):
        unknown = date(2030, 4, 4)
    label = f"{unknown.strftime('%B')} {unknown.day}"
    assert grounding.validate_prose(f"Due {label}.", state)
    assert grounding.validate_prose("Due December 29, 2027.", state)
    status, _ = grounding.ground_llm_response(f"The deadline is {label}.", state)
    assert status == "fallback"


def test_numbers_inside_dates_do_not_hide_other_bad_numbers():
    state = evidence_state()
    # 29 is part of an allowed date, but 99 is not in the evidence.
    issues = grounding.validate_prose("Due December 29 with 99 open tasks.", state)
    assert any("99" in issue for issue in issues)


# ------------------------------------------------------------------ (d) failure caveat
def test_caveat_names_failed_and_empty_tools_even_when_model_omits_them():
    state = evidence_state()
    state["mode"] = "llm"
    state["tool_results"] = [
        {"tool": "get_overdue_tasks", "ok": False, "error": "Database timeout", "data": None},
        {"tool": "get_upcoming_deadlines", "ok": True, "data": None},
        {"tool": "get_team_workload", "ok": True, "data": {}},
    ]
    llm.set_chat_model(FakeLLM("The project is active."))
    try:
        result = graph_module.final_response(state)
    finally:
        llm.reset_chat_model()

    text = result["final_response"]
    assert result["grounding"] == "passed"  # the model prose itself is grounded
    assert text.startswith("The project is active.")
    assert "system note" in text.lower()
    assert "get_overdue_tasks (failed)" in text
    assert "get_upcoming_deadlines (no data)" in text
    assert "get_team_workload (no data)" in text


def test_caveat_is_empty_when_all_tools_return_data():
    assert grounding.failure_caveat(evidence_state()) == ""
    assert grounding.append_failure_caveat("answer", evidence_state()) == "answer"


def test_envelope_with_no_records_counts_as_no_data():
    state = evidence_state()
    state["tool_results"] = [
        {
            "tool": "get_project_status",
            "ok": True,
            "data": {
                "project": {"name": "Grounding Test", "status": "active"},
                "metrics": {"total_tasks": 0, "completed_tasks": 0, "overdue_tasks": 0, "completion_percentage": 0.0},
                "risk_level": "low",
                "risk_score": 0,
                "findings": [],
            },
        },
        {"tool": "get_overdue_tasks", "ok": True, "data": {"scope": "project", "overdue_tasks": [], "count": 0}},
        {"tool": "get_project_tasks", "ok": True, "data": {"project": {"name": "Grounding Test"}, "tasks": [], "total": 0}},
    ]
    prose = "Grounding Test is doing well and everything is on track."
    status, text = grounding.finalize_llm_response(prose, state)
    assert status == "passed"
    assert text.startswith(prose)
    assert "get_project_status (no data)" in text
    assert "get_overdue_tasks (no data)" in text
    assert "get_project_tasks (no data)" in text


def test_offline_template_also_gets_failure_caveat():
    state = evidence_state()
    state["tool_results"] = [{"tool": "get_overdue_tasks", "ok": False, "error": "boom", "data": None}]
    status, text = grounding.finalize_offline_response(state)
    assert status == "offline"
    assert "get_overdue_tasks (failed)" in text


# ------------------------------------------------------------------ (e) offline mode
def test_offline_mode_skips_validation_and_keeps_template():
    state = evidence_state()
    expected = responder.compose_offline_response(state)
    result = graph_module.final_response(state)
    assert result["mode"] == "offline"
    assert result["grounding"] == "offline"
    # The deterministic template is kept, plus the basic-mode disclosure note.
    assert result["final_response"].startswith(expected)
    assert "**Basic mode note:**" in result["final_response"]
    assert "Project scope:" in result["final_response"]


def test_offline_api_run_records_offline_grounding(client, demo):
    h = demo["headers"]
    events = chat(client, h, "Which tasks are overdue?")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "Overdue tasks (2)" in done["text"]
    run = client.get(f"/api/ai/runs/{done['run_id']}", headers=h).json()
    assert run["mode"] == "offline"
    assert run["grounding"] == "offline"


# ------------------------------------------------------------------ (f) Phase 1b-ii exemptions and admitted constants
def test_general_intent_no_tool_turn_skips_claim_checks():
    state = {"intent": "general", "mode": "llm", "tool_results": [], "risk_findings": [], "proposed_actions": []}
    prose = "Hello! The deadline is 2027-01-03 and “Unknown Project” has 99 tasks."
    status, text = grounding.finalize_llm_response(prose, state)
    assert status == "passed"
    assert text == prose


def test_data_bearing_turn_still_rejects_unsupported_claims():
    state = evidence_state()
    state["mode"] = "llm"
    prose = "There are 7 overdue tasks in Website Redesign."
    status, text = grounding.finalize_llm_response(prose, state)
    assert status == "fallback"
    assert prose not in text


def test_today_and_default_7_day_window_are_admitted():
    state = evidence_state()
    assert grounding.validate_prose(f"Today is {date.today().isoformat()}.", state) == []
    assert grounding.validate_prose("The default window is 7 days.", state)  # no deadline tool ran
    state["tool_results"].append(
        {
            "tool": "get_upcoming_deadlines",
            "arguments": {"days": 7},
            "ok": True,
            "data": {"window_days": 7, "upcoming_tasks": [], "project_deadlines": []},
        }
    )
    assert grounding.validate_prose("The default window is 7 days.", state) == []


def test_grounding_today_follows_eval_clock(monkeypatch):
    monkeypatch.setenv("EVAL_TODAY", "2026-12-27")
    state = evidence_state()
    assert grounding.validate_prose("Today is 2026-12-27.", state) == []


def test_quote_trailing_punctuation_and_scope_name_match_evidence():
    state = evidence_state()
    assert grounding.validate_prose("“Fix checkout on mobile.” is overdue.", state) == []
    state["tool_results"] = [
        {
            "tool": "get_team_workload",
            "arguments": {},
            "ok": True,
            "data": {"scope": "Eval Website Launch", "members": [], "average_open_tasks": 0},
        }
    ]
    assert grounding.validate_prose("Workload for “Eval Website Launch” is balanced.", state) == []


# ------------------------------------------------------------------ (g) Phase 1b-iv honest grounding
def _project_tasks_state(status_counts: dict[str, int], total: int = 10, tasks: list[dict] | None = None) -> dict:
    state = evidence_state()
    if tasks is None:
        tasks = [
            {
                "id": "6b2f0c1a-2d2e-4f6a-9b2c-1a2b3c4d5e6f",
                "title": "Fix checkout on mobile",
                "status": "todo",
                "priority": "high",
                "assignee": "Alex Rivera",
                "due_date": None,
                "is_overdue": False,
                "is_critical": False,
                "is_blocked": False,
                "created_at": "2026-12-29T06:12:00Z",
            }
        ]
    state["tool_results"] = [
        {
            "tool": "get_project_tasks",
            "arguments": {},
            "ok": True,
            "error": None,
            "summary": "task list",
            "data": {
                "project": {"id": "7f0c2f0e-1234-5678-9abc-def012345678", "name": "Website Redesign"},
                "tasks": tasks,
                "counts_by_status": {},
                "status_counts": status_counts,
                "total": total,
            },
        }
    ]
    return state


def test_status_counts_prose_with_matching_counts_passes():
    state = _project_tasks_state(
        {"backlog": 0, "todo": 6, "in_progress": 2, "in_review": 1, "done": 1}
    )
    prose = "Todo: 6, In progress: 2."
    assert grounding.validate_prose(prose, state) == []
    status, text = grounding.finalize_llm_response(prose, state)
    assert status == "passed"
    assert text == prose


def test_status_counts_prose_with_wrong_count_falls_back_and_records_violations():
    state = _project_tasks_state(
        {"backlog": 0, "todo": 6, "in_progress": 2, "in_review": 1, "done": 1}
    )
    state["mode"] = "llm"
    llm.set_chat_model(FakeLLM("Todo: 5, In progress: 2."))
    try:
        result = graph_module.final_response(state)
    finally:
        llm.reset_chat_model()

    assert result["grounding"] == "fallback"
    assert any("number 5" in violation for violation in result["grounding_violations"])
    assert "Todo: 5" not in result["final_response"]


def test_digits_inside_uuid_and_timestamp_do_not_ground_a_number():
    state = _project_tasks_state(
        {"backlog": 0, "todo": 0, "in_progress": 0, "in_review": 0, "done": 0},
        total=10,
    )
    allowed = grounding.allowed_sets(grounding.build_evidence_corpus(state))
    # The UUID contains 6 and 2; the timestamp contains 2. None is a numeric field.
    assert Decimal("6") not in allowed.numbers
    assert Decimal("2") not in allowed.numbers
    issues = grounding.validate_prose("There are 6 todo tasks.", state)
    assert any("number 6" in issue for issue in issues)
    status, _ = grounding.ground_llm_response("There are 6 todo tasks.", state)
    assert status == "fallback"


def test_numeric_leaf_value_grounds_its_claim():
    state = _project_tasks_state(
        {"backlog": 0, "todo": 0, "in_progress": 0, "in_review": 0, "done": 0},
        total=10,
        tasks=[],
    )
    allowed = grounding.allowed_sets(grounding.build_evidence_corpus(state))
    assert Decimal("10") in allowed.numbers
    prose = "There are 10 tasks."
    assert grounding.validate_prose(prose, state) == []
    status, text = grounding.ground_llm_response(prose, state)
    assert status == "passed"
    assert text == prose


# ------------------------------------------------------------------ (h) Phase 1b-v provenance allowlist
def _status_data(tasks: list[dict] | None = None) -> dict:
    return {
        "project": {"name": "Website Redesign", "status": "active"},
        "metrics": {
            "total_tasks": 0,
            "completed_tasks": 0,
            "completion_percentage": 0.0,
            "overdue_tasks": 0,
            "blocked_tasks": 0,
            "in_progress_tasks": 0,
            "unassigned_open_tasks": 0,
        },
        "risk_level": "low",
        "risk_score": 0.0,
        "findings": [],
        "tasks": tasks or [],
    }


def _finding_state(finding: dict, tool_data: dict | None = None) -> dict:
    data = tool_data if tool_data is not None else _status_data()
    return {
        "intent": "information",
        "mode": "llm",
        "user_message": "Check project risk.",
        "context": {},
        "validation": {},
        "risk_assessment": None,
        "risk_findings": [finding],
        "proposed_actions": [],
        "proposal_errors": [],
        "history": [],
        "memory": [],
        "warnings": [],
        "events": [],
        "tool_results": [
            {"tool": "get_project_status", "arguments": {}, "ok": True, "error": None, "summary": "status", "data": data}
        ],
    }


def test_finding_recommended_next_step_48_hours_grounds_prose():
    state = _finding_state(
        {
            "category": "critical_tasks_incomplete",
            "severity": "high",
            "title": "1 critical task not completed",
            "evidence": ["“QA navigation” (todo)"],
            "recommended_next_step": "Give critical tasks a named owner and a date in the next 48 hours.",
            "affected_task_ids": [],
        }
    )
    prose = "Give the critical task a date in the next 48 hours."
    assert grounding.validate_prose(prose, state) == []
    status, text = grounding.ground_llm_response(prose, state)
    assert status == "passed"
    assert text == prose


def test_report_deterministic_summary_100_grounds_prose():
    state = evidence_state()
    state["tool_results"] = [
        {
            "tool": "generate_project_report",
            "arguments": {},
            "ok": True,
            "error": None,
            "summary": "report",
            "data": {
                "project": {"name": "Eval Website Launch"},
                "risk_level": "high",
                "risk_score": 80.0,
                "findings": [],
                "upcoming_deadlines": [],
                "deterministic_summary": "Eval Website Launch is at high risk (score 80/100) with 10.0% of tasks done (1/10).",
            },
        }
    ]
    prose = "The risk score is on a 100-point scale."
    assert grounding.validate_prose(prose, state) == []
    status, text = grounding.ground_llm_response(prose, state)
    assert status == "passed"
    assert text == prose


def test_user_written_task_title_404_does_not_ground_prose():
    state = _finding_state(
        {
            "category": "overdue_tasks",
            "severity": "medium",
            "title": "1 overdue task",
            "evidence": ["“Fix checkout on mobile” was due 2026-12-25 (3 days ago)"],
            "recommended_next_step": "Re-plan the overdue item.",
            "affected_task_ids": [],
        },
        tool_data=_status_data(tasks=[{"title": "Fix 404 error", "status": "todo"}]),
    )
    allowed = grounding.allowed_sets(grounding.build_evidence_corpus(state))
    assert Decimal("404") not in allowed.numbers
    prose = "There are 404 open tasks."
    assert grounding.validate_prose(prose, state)
    status, _, violations = grounding.ground_llm_response_detailed(prose, state)
    assert status == "fallback"
    assert any("number 404" in violation for violation in violations)


def test_ai_risk_summary_number_does_not_ground_prose():
    state = _finding_state(
        {
            "category": "overdue_tasks",
            "severity": "medium",
            "title": "1 overdue task",
            "evidence": ["“Fix checkout on mobile” was due 2026-12-25 (3 days ago)"],
            "recommended_next_step": "Re-plan the overdue item.",
            "affected_task_ids": [],
        }
    )
    state["risk_assessment"] = {
        "summary": "The model says the risk score is 404 and falling.",
        "source": "ai",
        "ai_generated": True,
        "findings": [],
    }
    allowed = grounding.allowed_sets(grounding.build_evidence_corpus(state))
    assert Decimal("404") not in allowed.numbers
    status, _ = grounding.ground_llm_response("The risk score is 404.", state)
    assert status == "fallback"


def test_finding_evidence_masks_iso_dates_but_keeps_day_counts():
    state = _finding_state(
        {
            "category": "overdue_tasks",
            "severity": "medium",
            "title": "1 overdue task",
            "evidence": ["“Fix checkout on mobile” was due 2026-12-25 (3 days ago)"],
            "recommended_next_step": "Re-plan the overdue item.",
            "affected_task_ids": [],
        }
    )
    allowed = grounding.allowed_sets(grounding.build_evidence_corpus(state))
    assert Decimal("3") in allowed.numbers
    assert Decimal("25") not in allowed.numbers
    assert grounding.validate_prose("It was due 3 days ago.", state) == []
    status, _ = grounding.ground_llm_response("There are 25 tasks.", state)
    assert status == "fallback"
