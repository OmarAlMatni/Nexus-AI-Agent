"""Phase 2A tests: real read-tool arguments and code-side resolution (fake-LLM seam, no API key)."""
from types import SimpleNamespace

import pytest

from app.agents import llm, schemas
from tests.conftest import add_member, chat, done_event, signup


class _Structured:
    def __init__(self, model, schema):
        self.model = model
        self.schema = schema

    def invoke(self, messages):
        if self.schema is schemas.IntentDecision:
            return schemas.IntentDecision(intent=self.model.intent, reasoning="fake intent")
        if self.schema is schemas.ExecutionPlan:
            if self.model.plan_error:
                raise RuntimeError(self.model.plan_error)
            return schemas.ExecutionPlan(tools=self.model.plan_tools, needs_risk_analysis=self.model.needs_risk)
        if self.schema is schemas.ActionPlan:
            return schemas.ActionPlan(actions=self.model.actions or [])
        raise AssertionError(f"Unexpected schema {self.schema}")


class FakeModel:
    """Minimal chat model that implements the llm.py seam without an API key."""

    def __init__(
        self,
        plan_tools,
        *,
        intent="information",
        needs_risk=False,
        answer="**Filtered tasks.** Here is the data.",
        actions=None,
        plan_error=None,
    ):
        self.plan_tools = plan_tools
        self.intent = intent
        self.needs_risk = needs_risk
        self.answer = answer
        self.actions = actions
        self.plan_error = plan_error

    def with_structured_output(self, schema):
        return _Structured(self, schema)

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


def _run(client, headers, run_id):
    return client.get(f"/api/ai/runs/{run_id}", headers=headers).json()


# ------------------------------------------------------------------ (a) filtered plan -> resolved ids
def test_filtered_plan_passes_resolved_ids_to_tool(client, demo, fake_model):
    fake_model(
        FakeModel(
            [
                {
                    "name": "get_project_tasks",
                    "arguments": {"project_name": "Website Redesign", "assignee_name": "Alex", "status": "in_progress"},
                }
            ]
        )
    )
    events = chat(client, demo["headers"], "Show in-progress tasks assigned to Alex in Website Redesign.")
    done = done_event(events)
    assert done["status"] == "completed"
    run = _run(client, demo["headers"], done["run_id"])
    assert run["mode"] == "llm"
    assert run["plan"]["resolution"]["status"] == "ok"
    assert run["tool_calls"], "the resolved tool should run"
    call = run["tool_calls"][0]
    assert call["tool"] == "get_project_tasks"
    assert call["ok"] is True
    assert call["arguments"]["project_id"] == demo["project"]["id"]
    assert call["arguments"]["assignee_id"] == demo["alex"]["user_id"]
    assert call["arguments"]["status"] == "in_progress"
    tasks = run["tool_results"][0]["data"]["tasks"]
    assert {t["title"] for t in tasks} == {"Fix checkout on mobile", "Design pricing page"}
    assert all(t["assignee_id"] == demo["alex"]["user_id"] for t in tasks)
    # Pre-resolution plan is kept exactly as planned; resolution is stored separately.
    assert run["plan"]["source"] == "llm"
    assert run["plan"]["fallback_reason"] is None
    assert run["plan"]["calls"] == [
        {
            "name": "get_project_tasks",
            "arguments": {"project_name": "Website Redesign", "assignee_name": "Alex", "status": "in_progress"},
        }
    ]
    resolution = run["plan"]["resolution"]
    assert resolution["resolved_calls"][0]["arguments"]["project_id"] == demo["project"]["id"]
    assert resolution["resolved_calls"][0]["arguments"]["assignee_id"] == demo["alex"]["user_id"]
    resolution_events = [e for e in events if e.get("type") == "resolution"]
    assert resolution_events and resolution_events[-1]["status"] == "ok"
    assert resolution_events[-1]["resolved_calls"][0]["arguments"]["assignee_id"] == demo["alex"]["user_id"]


# ------------------------------------------------------------------ (b) unknown project name
def test_unknown_project_name_ends_run_honestly_without_running_tools(client, demo, fake_model):
    fake_model(FakeModel([{"name": "get_overdue_tasks", "arguments": {"project_name": "Ghost Project"}}]))
    events = chat(client, demo["headers"], "Show overdue tasks for Ghost Project.")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "Ghost Project" in done["text"]
    assert "not found in this workspace" in done["text"]
    assert "Website Redesign" in done["text"]  # available candidate
    run = _run(client, demo["headers"], done["run_id"])
    assert run["mode"] == "llm"
    assert run["status"] == "completed"
    assert run["tool_calls"] == [] and run["tool_results"] == []
    assert run["plan"]["resolution"]["status"] == "error"
    assert "Ghost Project" in run["plan"]["resolution"]["message"]
    assert not [e for e in events if e["type"] == "tool_result"]


# ------------------------------------------------------------------ (c) two members named Sam
def test_ambiguous_member_lists_both_candidates_and_runs_no_tool(client, demo, fake_model):
    add_member(client, demo["headers"], demo["owner"], "sam.taylor@test.dev", "Sam Taylor")
    fake_model(
        FakeModel(
            [{"name": "get_project_tasks", "arguments": {"project_name": "Website Redesign", "assignee_name": "Sam"}}]
        )
    )
    events = chat(client, demo["headers"], "Show the tasks assigned to Sam in Website Redesign.")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "More than one workspace member" in done["text"]
    assert "Sam Chen" in done["text"] and "Sam Taylor" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    assert run["tool_calls"] == [] and run["tool_results"] == []
    assert run["plan"]["resolution"]["status"] == "error"
    assert "Sam Chen" in run["plan"]["resolution"]["message"]
    assert "Sam Taylor" in run["plan"]["resolution"]["message"]


# ------------------------------------------------------------------ (d) model-supplied scope is stripped
def test_model_supplied_scopes_are_stripped_and_session_scope_wins(client, demo, fake_model):
    other = signup(client, "other@test.dev", "Other Owner", "Other Workspace")
    r = client.post(
        "/api/projects",
        headers=other["headers"],
        json={"name": "Other Project", "key": "OTH", "description": "Other", "priority": "medium"},
    )
    assert r.status_code == 201, r.text
    other_project = r.json()
    r = client.post(
        f"/api/projects/{other_project['id']}/tasks",
        headers=other["headers"],
        json={"title": "Other overdue task", "due_date": "2020-01-01"},
    )
    assert r.status_code == 201, r.text

    fake_model(
        FakeModel(
            [
                {
                    "name": "get_overdue_tasks",
                    "arguments": {
                        "project_name": "Website Redesign",
                        "workspace_id": other["workspace"]["id"],
                        "user_id": other["user"]["id"],
                    },
                }
            ]
        )
    )
    events = chat(client, demo["headers"], "Which tasks are overdue in Website Redesign?")
    done = done_event(events)
    assert done["status"] == "completed"
    run = _run(client, demo["headers"], done["run_id"])
    call = run["tool_calls"][0]
    assert call["ok"] is True
    assert "workspace_id" not in call["arguments"]
    assert "user_id" not in call["arguments"]
    assert call["arguments"]["project_id"] == demo["project"]["id"]
    titles = {t["title"] for t in run["tool_results"][0]["data"]["overdue_tasks"]}
    assert titles == {"Fix checkout on mobile", "Migrate blog content"}
    assert "Other overdue task" not in titles


def test_me_filter_resolves_to_the_signed_in_user(client, demo, fake_model):
    fake_model(FakeModel([{"name": "get_project_tasks", "arguments": {"assignee_name": "me"}}]))
    events = chat(client, demo["headers"], "Show the tasks assigned to me.")
    done = done_event(events)
    assert done["status"] == "completed"
    run = _run(client, demo["headers"], done["run_id"])
    call = run["tool_calls"][0]
    assert call["ok"] is True
    assert call["arguments"]["assignee_id"] == demo["owner"]["user"]["id"]
    assert call["arguments"].get("assignee_name") is None


# ------------------------------------------------------------------ (e) project name from another workspace
def test_project_name_from_another_workspace_never_resolves(client, demo, fake_model):
    other = signup(client, "other2@test.dev", "Other Owner", "Other Workspace")
    r = client.post(
        "/api/projects",
        headers=other["headers"],
        json={"name": "Secret Launch", "key": "SEC", "description": "Other", "priority": "medium"},
    )
    assert r.status_code == 201, r.text

    fake_model(FakeModel([{"name": "get_project_status", "arguments": {"project_name": "Secret Launch"}}]))
    events = chat(client, demo["headers"], "What is the status of Secret Launch?")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "Secret Launch" in done["text"]
    assert "not found in this workspace" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    assert run["tool_calls"] == [] and run["tool_results"] == []
    assert run["plan"]["resolution"]["status"] == "error"
    assert "Secret Launch" in run["plan"]["resolution"]["message"]


# ------------------------------------------------------------------ (f) invalid argument values
def test_invalid_enum_value_is_reported_honestly_and_not_defaulted(client, demo, fake_model):
    fake_model(
        FakeModel([{"name": "get_project_tasks", "arguments": {"project_name": "Website Redesign", "status": "blocked"}}])
    )
    events = chat(client, demo["headers"], "Show the blocked tasks in Website Redesign.")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "Invalid arguments for get_project_tasks" in done["text"]
    assert "status" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    assert run["tool_calls"] == [] and run["tool_results"] == []
    assert run["plan"]["resolution"]["status"] == "error"


def test_unknown_argument_name_and_malformed_arguments_are_reported(client, demo, fake_model):
    fake_model(FakeModel([{"name": "get_overdue_tasks", "arguments": {"project": "Website Redesign"}}]))
    events = chat(client, demo["headers"], "Which tasks are overdue?")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "Invalid arguments for get_overdue_tasks" in done["text"]
    assert "project" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    assert run["tool_calls"] == []

    fake_model(FakeModel([{"name": "get_overdue_tasks", "arguments": "not-an-object"}]))
    events = chat(client, demo["headers"], "Which tasks are overdue?")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "arguments must be a JSON object" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    assert run["tool_calls"] == []


# ------------------------------------------------------------------ (g) legacy names-only plan
def test_legacy_names_only_execution_plan_normalizes_arguments_to_empty_dict():
    plan = schemas.ExecutionPlan(tools=["get_overdue_tasks", "get_project_tasks"], needs_risk_analysis=False)
    assert [(t.name, t.arguments) for t in plan.tools] == [("get_overdue_tasks", {}), ("get_project_tasks", {})]


def test_offline_names_only_plan_still_works(client, demo):
    events = chat(client, demo["headers"], "Which tasks are overdue?")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "Fix checkout on mobile" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    assert run["mode"] == "offline"
    assert run["plan"]["tools"] == ["get_overdue_tasks"]
    assert run["plan"]["fallback_reason"]
    assert run["plan"]["resolution"]["status"] == "ok"
    assert run["tool_calls"][0]["tool"] == "get_overdue_tasks"
    assert run["tool_calls"][0]["ok"] is True
    assert run["tool_results"][0]["ok"] is True


# ------------------------------------------------------------------ assignee filters on overdue/blocked tools
def test_assignee_filter_resolves_and_filters_overdue_tasks(client, demo, fake_model):
    fake_model(
        FakeModel(
            [
                {
                    "name": "get_overdue_tasks",
                    "arguments": {"project_name": "Website Redesign", "assignee_name": "Sam Chen"},
                }
            ]
        )
    )
    events = chat(client, demo["headers"], "Show me Sam Chen's overdue tasks in Website Redesign.")
    done = done_event(events)
    assert done["status"] == "completed"
    run = _run(client, demo["headers"], done["run_id"])
    call = run["tool_calls"][0]
    assert call["tool"] == "get_overdue_tasks"
    assert call["arguments"]["project_id"] == demo["project"]["id"]
    assert call["arguments"]["assignee_id"] == demo["sam"]["user_id"]
    titles = {t["title"] for t in run["tool_results"][0]["data"]["overdue_tasks"]}
    assert titles == {"Migrate blog content"}
    assert "Fix checkout on mobile" not in titles


def test_assignee_filter_resolves_and_filters_blocked_tasks(client, demo, fake_model):
    fake_model(
        FakeModel(
            [
                {
                    "name": "get_blocked_tasks",
                    "arguments": {"project_name": "Website Redesign", "assignee_name": "Alex Rivera"},
                }
            ]
        )
    )
    events = chat(client, demo["headers"], "Show Alex Rivera's blocked tasks in Website Redesign.")
    done = done_event(events)
    assert done["status"] == "completed"
    run = _run(client, demo["headers"], done["run_id"])
    call = run["tool_calls"][0]
    assert call["tool"] == "get_blocked_tasks"
    assert call["arguments"]["project_id"] == demo["project"]["id"]
    assert call["arguments"]["assignee_id"] == demo["alex"]["user_id"]
    titles = {t["title"] for t in run["tool_results"][0]["data"]["blocked_tasks"]}
    assert titles == {"Launch pricing test"}

    fake_model(
        FakeModel(
            [
                {
                    "name": "get_blocked_tasks",
                    "arguments": {"project_name": "Website Redesign", "assignee_name": "Sam Chen"},
                }
            ]
        )
    )
    events = chat(client, demo["headers"], "Show Sam Chen's blocked tasks in Website Redesign.")
    done = done_event(events)
    run = _run(client, demo["headers"], done["run_id"])
    assert run["tool_calls"][0]["arguments"]["assignee_id"] == demo["sam"]["user_id"]
    assert run["tool_results"][0]["data"]["blocked_tasks"] == []


# ------------------------------------------------------------------ fallback / offline honesty
def test_planner_provider_error_falls_back_honestly_with_named_filters(client, demo, fake_model):
    fake_model(FakeModel([], plan_error="provider unavailable"))
    events = chat(client, demo["headers"], "Show me Sam Chen's overdue tasks in Website Redesign.")
    done = done_event(events)
    assert done["status"] == "completed"
    text = done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    assert run["mode"] == "offline_fallback"
    plan = run["plan"]
    assert plan["source"] == "offline"
    assert plan["fallback_reason"] and "AI provider error during planning" in plan["fallback_reason"]
    assert plan["calls"] == [
        {"name": "get_overdue_tasks", "arguments": {"project_name": "Website Redesign", "assignee_name": "Sam Chen"}}
    ]
    assert plan["resolution"]["status"] == "ok"
    resolved = plan["resolution"]["resolved_calls"][0]["arguments"]
    assert resolved["project_id"] == demo["project"]["id"]
    assert resolved["assignee_id"] == demo["sam"]["user_id"]
    call = run["tool_calls"][0]
    assert call["arguments"]["project_id"] == demo["project"]["id"]
    assert call["arguments"]["assignee_id"] == demo["sam"]["user_id"]
    titles = {t["title"] for t in run["tool_results"][0]["data"]["overdue_tasks"]}
    assert titles == {"Migrate blog content"}
    assert "Fix checkout on mobile" not in text
    low = text.lower()
    assert "basic mode note" in low
    assert "ai planner was unavailable" in low
    assert "website redesign" in low and "named in your request" in low
    assert "not applied: none" in low
    assert "other qualifiers" in low


def test_offline_basic_mode_names_auto_selected_scope_and_unapplied_names(client, demo):
    from tests.conftest import day

    r = client.post(
        "/api/projects",
        headers=demo["headers"],
        json={"name": "Second Project", "key": "SEC", "description": "Earlier deadline", "priority": "medium", "due_date": day(1).isoformat()},
    )
    assert r.status_code == 201, r.text
    events = chat(client, demo["headers"], "Show me Sam Chen's overdue tasks for Ghost Launch.")
    done = done_event(events)
    assert done["status"] == "completed"
    low = done["text"].lower()
    assert "basic mode was used" in low
    assert "second project" in low and "auto-selected" in low
    assert "ghost launch" in low and "not found in this workspace" in low
    run = _run(client, demo["headers"], done["run_id"])
    assert run["mode"] == "offline"
    assert run["plan"]["unapplied_references"]
    assert any("Ghost Launch" in item for item in run["plan"]["unapplied_references"])


# ------------------------------------------------------------------ action-path assignee honesty
def test_action_unknown_assignee_reports_honestly_without_proposal(client, demo, fake_model):
    fake_model(
        FakeModel(
            [],
            intent="action",
            actions=[
                schemas.ActionItem(
                    tool_name="create_task",
                    project_name="Website Redesign",
                    title="clean up old tickets",
                    assignee_name="Nobody Here",
                    explanation="requested",
                )
            ],
        )
    )
    events = chat(client, demo["headers"], "Create a task to clean up old tickets and assign it to Nobody Here.")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "could not prepare" in done["text"]
    assert "Nobody Here" in done["text"]
    assert "Alex Rivera" in done["text"]
    assert "No workspace member" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    proposals = client.get("/api/ai/proposals", headers=demo["headers"], params={"conversation_id": run["conversation_id"]}).json()
    assert proposals == []
    assert not [e for e in events if e.get("type") == "proposal"]


def test_action_ambiguous_assignee_lists_candidates_without_proposal(client, demo, fake_model):
    add_member(client, demo["headers"], demo["owner"], "sam.taylor@test.dev", "Sam Taylor")
    fake_model(
        FakeModel(
            [],
            intent="action",
            actions=[
                schemas.ActionItem(
                    tool_name="create_task",
                    project_name="Website Redesign",
                    title="clean up old tickets",
                    assignee_name="Sam",
                    explanation="requested",
                )
            ],
        )
    )
    events = chat(client, demo["headers"], "Create a task to clean up old tickets and assign it to Sam.")
    done = done_event(events)
    assert done["status"] == "completed"
    assert "could not prepare" in done["text"]
    assert "Sam Chen" in done["text"] and "Sam Taylor" in done["text"]
    assert "More than one member matches" in done["text"]
    run = _run(client, demo["headers"], done["run_id"])
    proposals = client.get("/api/ai/proposals", headers=demo["headers"], params={"conversation_id": run["conversation_id"]}).json()
    assert proposals == []
    assert not [e for e in events if e.get("type") == "proposal"]
