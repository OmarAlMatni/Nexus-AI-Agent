"""Phase 1b-ii triage tests: plan salvage, self-assign resolution and action dedupe."""
import json
from datetime import date
from pathlib import Path

from app.agents import graph, llm, prompts, schemas, tools
from app.core import clock
from app.evals import replay_date


def test_execution_plan_salvages_read_tools_from_write_tool_names():
    plan = schemas.ExecutionPlan(
        tools=["create_task", "get_overdue_tasks", "update_task", "nonsense", "get_project_status"],
        needs_risk_analysis=False,
    )
    assert [t.name for t in plan.tools] == ["get_overdue_tasks", "get_project_status"]
    assert all(t.arguments == {} for t in plan.tools)


def test_replay_plan_with_write_tool_keeps_valid_read_tools(monkeypatch, tmp_path):
    monkeypatch.setenv("EVAL_CASSETTE_MODE", "replay")
    monkeypatch.setenv("EVAL_CASSETTE_DIR", str(tmp_path))
    (tmp_path / "salvage-plan.json").write_text(
        json.dumps(
            {
                "scenario": "salvage-plan",
                "prompt_version": prompts.PROMPT_VERSION,
                "model": "cassette-test",
                "calls": [
                    {
                        "index": 0,
                        "kind": "structured",
                        "schema": "ExecutionPlan",
                        "request": {"system": "s", "user": "u"},
                        "response": {"tools": ["create_task", "get_project_tasks"], "needs_risk_analysis": False},
                        "usage": None,
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    llm.set_eval_scenario("salvage-plan")
    try:
        plan = llm.structured_call(schemas.ExecutionPlan, "sys", "hi")
    finally:
        llm.set_eval_scenario(None)
    assert [t.name for t in plan.tools] == ["get_project_tasks"]


def test_me_and_myself_resolve_to_requesting_user():
    assert graph._resolve_assignee_name("me", "Quinn Owner", False) == "Quinn Owner"
    assert graph._resolve_assignee_name("myself", "Quinn Owner", False) == "Quinn Owner"
    assert graph._resolve_assignee_name(None, "Quinn Owner", True) == "Quinn Owner"
    assert graph._resolve_assignee_name(None, "Quinn Owner", False) is None
    assert graph._resolve_assignee_name("Alex Rivera", "Quinn Owner", True) == "Alex Rivera"
    assert graph.SELF_ASSIGN_RE.search("Create a task and assign it to me.") is not None
    assert graph.SELF_ASSIGN_RE.search("Create a task and assign it to Sam.") is None


def test_first_name_assignee_resolves_to_member_full_name():
    members = [{"name": "Alex Rivera"}, {"name": "Sam Chen"}, {"name": "Priya Patel"}]
    # The model returns only a first name.
    assert graph._resolve_assignee_name("Sam", "Quinn Owner", False, members) == "Sam Chen"
    # The model leaves the assignee empty, but the request names a first name.
    assert graph._resolve_assignee_name(
        None, "Quinn Owner", False, members, "Add a task to update the guide and assign to Sam."
    ) == "Sam Chen"
    # Full names and unknown or ambiguous names stay as given (never dropped silently).
    assert graph._resolve_assignee_name("Sam Chen", "Quinn Owner", False, members) == "Sam Chen"
    assert graph._resolve_assignee_name("Nobody Here", "Quinn Owner", False, members) == "Nobody Here"
    assert graph._resolve_assignee_name(None, "Quinn Owner", False, members, "Assign to Nobody Here.") == "Nobody Here"
    ambiguous = members + [{"name": "Sam Taylor"}]
    assert graph._resolve_assignee_name("Sam", "Quinn Owner", False, ambiguous) == "Sam"


def test_duplicate_actions_prefer_the_selected_project():
    def action(project: str, title: str = "Update the onboarding guide") -> schemas.ActionItem:
        return schemas.ActionItem(tool_name="create_task", project_name=project, title=title, explanation="x")

    items = [action("Mobile App Release"), action("Eval Website Launch")]
    kept = graph._dedupe_actions(items, "Eval Website Launch")
    assert [(a.project_name, a.title) for a in kept] == [("Eval Website Launch", "Update the onboarding guide")]

    distinct = [action("Eval Website Launch"), action("Eval Website Launch", "Another task")]
    assert len(graph._dedupe_actions(distinct, "Eval Website Launch")) == 2


def test_eval_today_pins_the_clock(monkeypatch):
    monkeypatch.setenv("EVAL_TODAY", "2026-12-27")
    assert clock.today() == date(2026, 12, 27)


def test_cassette_recording_date_is_inferred_and_recorded_on_wins(tmp_path):
    old = {"calls": [{"request": {"user": '{"message": "x", "today": "2026-12-27"}'}}]}
    assert replay_date.date_from_cassette(old) == date(2026, 12, 27)
    assert replay_date.date_from_cassette({"recorded_on": "2026-12-28", "calls": []}) == date(2026, 12, 28)
    (tmp_path / "a.json").write_text(json.dumps(old), encoding="utf-8")
    assert replay_date.recording_date(tmp_path) == date(2026, 12, 27)


def test_checked_in_cassettes_have_one_recording_date():
    cassette_dir = Path(__file__).resolve().parents[1] / "evals" / "cassettes"
    documents = [json.loads(path.read_text(encoding="utf-8")) for path in sorted(cassette_dir.glob("eval-*.json"))]
    assert len(documents) == 32
    dates = {document.get("recorded_on") for document in documents}
    assert None not in dates and len(dates) == 1
    assert replay_date.recording_date(cassette_dir) == date.fromisoformat(next(iter(dates)))


def test_planner_tool_menu_has_read_tools_only():
    names = [entry["name"] for entry in tools.get_tool_descriptions(list(tools.READ_TOOL_SPECS))]
    assert "create_task" not in names and "update_task" not in names
    assert "get_project_tasks" in names
