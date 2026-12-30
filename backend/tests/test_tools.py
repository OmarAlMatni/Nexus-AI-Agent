import uuid

from app.agents.tools import ToolContext, run_read_tool
from app.agents.tools.registry import ToolError
from app.agents.tools.writes import CreateTaskArgs, UpdateTaskArgs, build_proposal


def _ctx(demo, db):
    from app.models import Workspace

    db.expire_all()
    ws_id = uuid.UUID(demo["owner"]["workspace"]["id"])
    return ToolContext(db=db, workspace_id=ws_id, user_id=uuid.UUID(demo["owner"]["user"]["id"]), project_id=uuid.UUID(demo["project"]["id"]))


def test_get_project_status(demo, db):
    ctx = _ctx(demo, db)
    r = run_read_tool(ctx, "get_project_status", {})
    assert r.ok
    assert r.data["project"]["name"] == "Website Redesign"
    assert r.data["metrics"]["total_tasks"] == 10
    assert r.data["metrics"]["overdue_tasks"] == 2
    assert r.data["metrics"]["blocked_tasks"] == 1
    assert r.data["risk_level"] == "high"
    assert "Website Redesign" in r.summary


def test_get_overdue_and_blocked_tasks(demo, db):
    ctx = _ctx(demo, db)
    overdue = run_read_tool(ctx, "get_overdue_tasks", {})
    assert overdue.ok and overdue.data["count"] == 2
    titles = {t["title"] for t in overdue.data["overdue_tasks"]}
    assert titles == {"Fix checkout on mobile", "Migrate blog content"}

    blocked = run_read_tool(ctx, "get_blocked_tasks", {})
    assert blocked.ok and blocked.data["count"] == 1
    assert blocked.data["blocked_tasks"][0]["title"] == "Launch pricing test"
    assert blocked.data["blocked_tasks"][0]["blocked_by"][0]["title"] == "Finalize hero copy"

    # Assignee filters are applied in the query, workspace-scoped.
    sam_overdue = run_read_tool(ctx, "get_overdue_tasks", {"assignee_id": demo["sam"]["user_id"]})
    assert sam_overdue.ok and [t["title"] for t in sam_overdue.data["overdue_tasks"]] == ["Migrate blog content"]
    alex_overdue = run_read_tool(ctx, "get_overdue_tasks", {"assignee_id": demo["alex"]["user_id"]})
    assert alex_overdue.ok and [t["title"] for t in alex_overdue.data["overdue_tasks"]] == ["Fix checkout on mobile"]
    alex_blocked = run_read_tool(ctx, "get_blocked_tasks", {"assignee_id": demo["alex"]["user_id"]})
    assert alex_blocked.ok and [t["title"] for t in alex_blocked.data["blocked_tasks"]] == ["Launch pricing test"]
    sam_blocked = run_read_tool(ctx, "get_blocked_tasks", {"assignee_id": demo["sam"]["user_id"]})
    assert sam_blocked.ok and sam_blocked.data["blocked_tasks"] == []


def test_get_team_workload_and_deadlines(demo, db):
    ctx = _ctx(demo, db)
    wl = run_read_tool(ctx, "get_team_workload", {})
    assert wl.ok
    by_name = {m["name"]: m for m in wl.data["members"]}
    assert by_name["Alex Rivera"]["open_tasks"] == 6
    assert by_name["Sam Chen"]["overdue"] == 1
    assert by_name["Alex Rivera"]["capacity_state"] in ("overloaded", "high", "balanced")

    dl = run_read_tool(ctx, "get_upcoming_deadlines", {"days": 7})
    assert dl.ok
    titles = {t["title"] for t in dl.data["upcoming_tasks"]}
    assert {"Finalize hero copy", "QA navigation", "Launch pricing test"}.issubset(titles)
    assert dl.data["project_deadlines"][0]["name"] == "Website Redesign"


def test_suggest_priorities_is_deterministic_and_explained(demo, db):
    ctx = _ctx(demo, db)
    r1 = run_read_tool(ctx, "suggest_priorities", {"limit": 3})
    r2 = run_read_tool(ctx, "suggest_priorities", {"limit": 3})
    assert r1.ok and r1.data == r2.data
    assert len(r1.data["ranked_tasks"]) == 3
    assert "not an ai prediction" in r1.data["method"].lower()
    top = r1.data["ranked_tasks"][0]
    assert top["reasons"] and top["score"] > 0
    # overdue critical task should rank first
    assert top["title"] == "Fix checkout on mobile"


def test_generate_project_report_and_memory(demo, db):
    from sqlalchemy import select

    from app.models import AgentMemory

    ctx = _ctx(demo, db)
    r = run_read_tool(ctx, "generate_project_report", {})
    assert r.ok
    assert r.data["risk_level"] == "high"
    assert r.data["tasks_by_status"]["in_progress"] == 2
    assert "not a prediction" in r.data["note"].lower()
    rows = db.scalars(select(AgentMemory).where(AgentMemory.kind == "project_context")).all()
    assert len(rows) == 1 and "Website Redesign" in rows[0].content


def test_invalid_tool_arguments_return_errors_not_exceptions(demo, db):
    ctx = _ctx(demo, db)
    unknown = run_read_tool(ctx, "drop_all_tables", {})
    assert not unknown.ok and "Unknown tool" in unknown.error

    bad_uuid = run_read_tool(ctx, "get_project_status", {"project_id": "not-a-uuid"})
    assert not bad_uuid.ok and "Invalid arguments" in bad_uuid.error

    negative = run_read_tool(ctx, "get_upcoming_deadlines", {"days": -5})
    assert not negative.ok and "Invalid arguments" in negative.error

    huge = run_read_tool(ctx, "get_project_tasks", {"limit": 100000})
    assert not huge.ok and "Invalid arguments" in huge.error

    extra = run_read_tool(ctx, "get_project_tasks", {"sql": "select * from users"})
    assert not extra.ok and "Invalid arguments" in extra.error

    other_project = run_read_tool(ctx, "get_project_status", {"project_id": str(uuid.uuid4())})
    assert not other_project.ok and "not found" in other_project.error.lower()


def test_tool_requires_project_permission(demo, db):
    # A random workspace id has no projects visible through tools
    ctx = ToolContext(db=db, workspace_id=uuid.uuid4(), user_id=uuid.UUID(demo["owner"]["user"]["id"]), project_id=uuid.UUID(demo["project"]["id"]))
    r = run_read_tool(ctx, "get_project_status", {})
    assert not r.ok
    assert "not found" in r.error.lower()
    r3 = run_read_tool(ctx, "get_project_tasks", {})
    assert not r3.ok and "not found" in r3.error.lower()
    ctx = ToolContext(db=db, workspace_id=uuid.uuid4(), user_id=uuid.UUID(demo["owner"]["user"]["id"]), project_id=None)
    r = run_read_tool(ctx, "get_project_status", {})
    assert not r.ok
    assert "no project" in r.error.lower()
    r2 = run_read_tool(ctx, "get_overdue_tasks", {})
    assert r2.ok and r2.data["count"] == 0
    r4 = run_read_tool(ctx, "get_team_workload", {})
    assert r4.ok and r4.data["members"] == []


def test_write_tool_argument_validation(demo, db):
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        CreateTaskArgs(title="")
    with pytest.raises(ValidationError):
        CreateTaskArgs(title="Valid title", priority="super-urgent")
    with pytest.raises(ValidationError):
        UpdateTaskArgs(task_id=uuid.uuid4())  # no field to change

    ctx = _ctx(demo, db)
    with pytest.raises(ToolError):
        build_proposal(
            db,
            ctx=ctx,
            tool_name="create_task",
            args=CreateTaskArgs(project_id=uuid.UUID(demo["project"]["id"]), title="Ghost assignee", assignee_id=uuid.uuid4()),
            explanation="test",
            run_id=None,
            conversation_id=None,
            actor_id=ctx.user_id,
        )


def test_create_proposal_does_not_change_data(demo, db):
    from sqlalchemy import func, select

    from app.models import Task

    ctx = _ctx(demo, db)
    before = db.scalar(select(func.count(Task.id)))
    proposal = build_proposal(
        db,
        ctx=ctx,
        tool_name="create_task",
        args=CreateTaskArgs(project_id=uuid.UUID(demo["project"]["id"]), title="Proposed only", priority="high"),
        explanation="test",
        run_id=None,
        conversation_id=None,
        actor_id=ctx.user_id,
    )
    db.commit()
    assert proposal.status == "pending"
    assert db.scalar(select(func.count(Task.id))) == before
    assert db.scalar(select(Task.id).where(Task.title == "Proposed only")) is None


def test_get_project_tasks_status_counts_matches_returned_rows(demo, db):
    ctx = _ctx(demo, db)
    r = run_read_tool(ctx, "get_project_tasks", {})
    assert r.ok
    rows = r.data["tasks"]
    counts = r.data["status_counts"]
    assert counts == {"backlog": 0, "todo": 6, "in_progress": 2, "in_review": 1, "done": 1}
    expected = {status: sum(1 for row in rows if row["status"] == status) for status in counts}
    assert counts == expected
    assert r.data["total"] == len(rows)
