"""Read-only agent tools. Every tool is workspace-scoped and returns structured data."""
from datetime import timedelta
from typing import Any, Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select

from app.agents.tools.registry import ToolContext, ToolError, resolve_project_id
from app.core import clock
from app.models import TASK_STATUSES, AgentMemory, Project, Task, TaskDependency, User, WorkspaceMember
from app.services.risk import compute_deterministic_assessment, deterministic_summary, load_project_tasks

PRIORITY_WEIGHT = {"urgent": 40, "high": 25, "medium": 10, "low": 4}


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _project(ctx: ToolContext, project_id: uuid.UUID | None, required: bool = True) -> Project | None:
    pid = resolve_project_id(ctx, project_id)
    if pid is None:
        if required:
            raise ToolError("No project is selected or specified. Choose a project first.")
        return None
    project = ctx.db.scalar(select(Project).where(Project.id == pid, Project.workspace_id == ctx.workspace_id))
    if project is None:
        raise ToolError("Project not found in this workspace.")
    return project


def _task_dict(t: Task, project: Project | None = None) -> dict[str, Any]:
    today = clock.today()
    return {
        "id": str(t.id),
        "title": t.title,
        "status": t.status,
        "priority": t.priority,
        "assignee": t.assignee.full_name if t.assignee else None,
        "assignee_id": str(t.assignee_id) if t.assignee_id else None,
        "due_date": t.due_date.isoformat() if t.due_date else None,
        "days_overdue": (today - t.due_date).days if t.due_date and t.status != "done" and t.due_date < today else 0,
        "is_overdue": bool(t.due_date and t.status != "done" and t.due_date < today),
        "is_critical": t.is_critical,
        "is_blocked": any(d.depends_on.status != "done" for d in t.dependencies) if t.status != "done" else False,
        "project_id": str(t.project_id),
        "project_name": project.name if project else None,
    }


def _tasks_with_relations(ctx: ToolContext, *, project_id: uuid.UUID | None, assignee_id: uuid.UUID | None = None):
    from sqlalchemy.orm import selectinload

    stmt = (
        select(Task, Project)
        .join(Project, Project.id == Task.project_id)
        .options(selectinload(Task.assignee), selectinload(Task.dependencies).selectinload(TaskDependency.depends_on))
        .where(Task.workspace_id == ctx.workspace_id)
    )
    if project_id is not None:
        stmt = stmt.where(Task.project_id == project_id)
    if assignee_id is not None:
        stmt = stmt.where(Task.assignee_id == assignee_id)
    return ctx.db.execute(stmt).unique().all()


def _assignee_name_matches(task: Task, assignee_name: str | None) -> bool:
    if not assignee_name:
        return True
    return bool(task.assignee and assignee_name.lower() in task.assignee.full_name.lower())


# ---------------------------------------------------------------- get_project_status
class ProjectStatusArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")


def get_project_status(ctx: ToolContext, args: ProjectStatusArgs):
    project = _project(ctx, args.project_id)
    assert project is not None
    tasks = load_project_tasks(ctx.db, ctx.workspace_id, project.id)
    assessment = compute_deterministic_assessment(project, tasks)
    m = assessment["metrics"]
    today = clock.today()
    data = {
        "project": {
            "id": str(project.id),
            "name": project.name,
            "key": project.key,
            "status": project.status,
            "priority": project.priority,
            "due_date": project.due_date.isoformat() if project.due_date else None,
            "days_until_due": (project.due_date - today).days if project.due_date else None,
            "description": project.description,
        },
        "metrics": m,
        "risk_level": assessment["risk_level"],
        "risk_score": assessment["score"],
        "findings": [{"category": f["category"], "severity": f["severity"], "title": f["title"]} for f in assessment["findings"]],
    }
    summary = (
        f"{project.name}: {m['completion_percentage']}% complete ({m['completed_tasks']}/{m['total_tasks']}), "
        f"{m['overdue_tasks']} overdue, {m['blocked_tasks']} blocked, risk {assessment['risk_level']}"
    )
    return data, summary


# ---------------------------------------------------------------- get_project_tasks
class ProjectTasksArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")
    status: Literal["backlog", "todo", "in_progress", "in_review", "done"] | None = None
    assignee_name: str | None = Field(default=None, max_length=120, description="Member name (or 'me') to filter by. Resolved to a workspace member id by the backend.")
    assignee_id: uuid.UUID | None = Field(default=None, description="Internal member id filter. Prefer assignee_name.")
    limit: int = Field(default=40, ge=1, le=100)


def get_project_tasks(ctx: ToolContext, args: ProjectTasksArgs):
    project = _project(ctx, args.project_id)
    assert project is not None
    rows = _tasks_with_relations(ctx, project_id=project.id)
    items = []
    for task, proj in rows:
        if args.status and task.status != args.status:
            continue
        if args.assignee_id is not None and task.assignee_id != args.assignee_id:
            continue
        if args.assignee_name and (not task.assignee or args.assignee_name.lower() not in task.assignee.full_name.lower()):
            continue
        items.append(_task_dict(task, proj))
    items = items[: args.limit]
    by_status: dict[str, int] = {}
    for t in items:
        by_status[t["status"]] = by_status.get(t["status"], 0) + 1
    # Deterministic per-status counts over the same rows returned above, with all
    # statuses present (zero when empty). The model can cite these counts honestly.
    status_counts: dict[str, int] = {status: 0 for status in TASK_STATUSES}
    for t in items:
        if t["status"] in status_counts:
            status_counts[t["status"]] += 1
    data = {
        "project": {"id": str(project.id), "name": project.name},
        "tasks": items,
        "counts_by_status": by_status,
        "status_counts": status_counts,
        "total": len(items),
    }
    summary = f"{len(items)} task(s) in {project.name}" + (f" ({args.status})" if args.status else "")
    return data, summary


# ---------------------------------------------------------------- get_overdue_tasks
class OverdueTasksArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")
    assignee_name: str | None = Field(default=None, max_length=120, description="Member name (or 'me') to filter by. Resolved to a workspace member id by the backend.")
    assignee_id: uuid.UUID | None = Field(default=None, description="Internal member id filter. Prefer assignee_name.")
    limit: int = Field(default=25, ge=1, le=100)


def get_overdue_tasks(ctx: ToolContext, args: OverdueTasksArgs):
    pid = resolve_project_id(ctx, args.project_id)
    if pid is not None:
        _project(ctx, pid)
    today = clock.today()
    rows = _tasks_with_relations(ctx, project_id=pid, assignee_id=args.assignee_id)
    items = [
        _task_dict(task, proj)
        for task, proj in rows
        if task.status != "done"
        and task.due_date is not None
        and task.due_date < today
        and _assignee_name_matches(task, args.assignee_name)
    ]
    items.sort(key=lambda x: x["days_overdue"], reverse=True)
    items = items[: args.limit]
    data = {"scope": "project" if pid else "workspace", "overdue_tasks": items, "count": len(items)}
    summary = f"{len(items)} overdue task(s) found"
    if items:
        summary += ": " + "; ".join(f"“{t['title']}” ({t['days_overdue']}d late)" for t in items[:3])
    return data, summary


# ---------------------------------------------------------------- get_blocked_tasks
class BlockedTasksArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")
    assignee_name: str | None = Field(default=None, max_length=120, description="Member name (or 'me') to filter by. Resolved to a workspace member id by the backend.")
    assignee_id: uuid.UUID | None = Field(default=None, description="Internal member id filter. Prefer assignee_name.")
    limit: int = Field(default=25, ge=1, le=100)


def get_blocked_tasks(ctx: ToolContext, args: BlockedTasksArgs):
    pid = resolve_project_id(ctx, args.project_id)
    if pid is not None:
        _project(ctx, pid)
    rows = _tasks_with_relations(ctx, project_id=pid, assignee_id=args.assignee_id)
    items = []
    for task, proj in rows:
        if task.status == "done" or not _assignee_name_matches(task, args.assignee_name):
            continue
        blocking = [d.depends_on for d in task.dependencies if d.depends_on and d.depends_on.status != "done"]
        if not blocking:
            continue
        entry = _task_dict(task, proj)
        entry["blocked_by"] = [
            {"id": str(d.id), "title": d.title, "status": d.status, "assignee": d.assignee.full_name if d.assignee else None}
            for d in blocking
        ]
        items.append(entry)
    items = items[: args.limit]
    data = {"scope": "project" if pid else "workspace", "blocked_tasks": items, "count": len(items)}
    summary = f"{len(items)} blocked task(s) found"
    if items:
        summary += ": " + "; ".join(f"“{t['title']}” waits on {', '.join('“' + b['title'] + '”' for b in t['blocked_by'])}" for t in items[:3])
    return data, summary


# ---------------------------------------------------------------- get_team_workload
class TeamWorkloadArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")


def get_team_workload(ctx: ToolContext, args: TeamWorkloadArgs):
    pid = resolve_project_id(ctx, args.project_id)
    project = _project(ctx, pid, required=False) if pid else None
    members = ctx.db.execute(
        select(User, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
        .where(WorkspaceMember.workspace_id == ctx.workspace_id)
        .order_by(User.full_name.asc())
    ).all()
    today = clock.today()
    stmt = select(Task).where(Task.workspace_id == ctx.workspace_id)
    if project is not None:
        stmt = stmt.where(Task.project_id == project.id)
    tasks = list(ctx.db.scalars(stmt).all())
    per_user: dict[str, dict[str, Any]] = {}
    for user, role in members:
        per_user[str(user.id)] = {
            "user_id": str(user.id),
            "name": user.full_name,
            "email": user.email,
            "role": role,
            "open_tasks": 0,
            "in_progress": 0,
            "overdue": 0,
            "completed": 0,
            "open_task_titles": [],
        }
    unassigned = 0
    for t in tasks:
        if t.assignee_id is None:
            if t.status != "done":
                unassigned += 1
            continue
        entry = per_user.get(str(t.assignee_id))
        if entry is None:
            continue
        if t.status == "done":
            entry["completed"] += 1
            continue
        entry["open_tasks"] += 1
        if t.status == "in_progress":
            entry["in_progress"] += 1
        if t.due_date and t.due_date < today:
            entry["overdue"] += 1
        if len(entry["open_task_titles"]) < 6:
            entry["open_task_titles"].append(t.title)
    workloads = sorted(per_user.values(), key=lambda e: (e["open_tasks"], e["overdue"]), reverse=True)
    open_counts = [w["open_tasks"] for w in workloads if w["open_tasks"] > 0]
    avg = (sum(open_counts) / len(open_counts)) if open_counts else 0
    for w in workloads:
        if w["open_tasks"] == 0:
            w["capacity_state"] = "idle"
        elif avg and w["open_tasks"] >= max(2 * avg, 4):
            w["capacity_state"] = "overloaded"
        elif w["open_tasks"] > avg + 1:
            w["capacity_state"] = "high"
        else:
            w["capacity_state"] = "balanced"
    data = {
        "scope": project.name if project else "workspace",
        "members": workloads,
        "unassigned_open_tasks": unassigned,
        "average_open_tasks": round(avg, 1),
    }
    summary = "Team workload: " + ", ".join(f"{w['name']} {w['open_tasks']} open" for w in workloads[:5]) if workloads else "No workspace members found"
    return data, summary


# ---------------------------------------------------------------- get_upcoming_deadlines
class UpcomingDeadlinesArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")
    days: int = Field(default=7, ge=1, le=60)


def get_upcoming_deadlines(ctx: ToolContext, args: UpcomingDeadlinesArgs):
    pid = resolve_project_id(ctx, args.project_id)
    if pid is not None:
        _project(ctx, pid)
    today = clock.today()
    horizon = today + timedelta(days=args.days)
    rows = _tasks_with_relations(ctx, project_id=pid)
    items = []
    for task, proj in rows:
        if task.status == "done" or task.due_date is None:
            continue
        if today <= task.due_date <= horizon:
            entry = _task_dict(task, proj)
            entry["days_left"] = (task.due_date - today).days
            items.append(entry)
    items.sort(key=lambda x: x["days_left"])
    items = items[:30]
    proj_stmt = select(Project).where(Project.workspace_id == ctx.workspace_id, Project.status != "archived", Project.due_date.is_not(None))
    if pid is not None:
        proj_stmt = proj_stmt.where(Project.id == pid)
    project_deadlines = []
    for p in ctx.db.scalars(proj_stmt).all():
        if p.due_date is not None and today <= p.due_date <= horizon:
            project_deadlines.append({"project_id": str(p.id), "name": p.name, "due_date": p.due_date.isoformat(), "days_left": (p.due_date - today).days})
    project_deadlines.sort(key=lambda x: x["days_left"])
    data = {"window_days": args.days, "upcoming_tasks": items, "project_deadlines": project_deadlines}
    summary = f"{len(items)} task deadline(s) and {len(project_deadlines)} project deadline(s) in the next {args.days} day(s)"
    return data, summary


# ---------------------------------------------------------------- suggest_priorities
class SuggestPrioritiesArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")
    limit: int = Field(default=8, ge=1, le=20)


def suggest_priorities(ctx: ToolContext, args: SuggestPrioritiesArgs):
    project = _project(ctx, args.project_id)
    assert project is not None
    rows = _tasks_with_relations(ctx, project_id=project.id)
    today = clock.today()
    # how many tasks each task blocks (unfinished dependents)
    dependents: dict[str, int] = {}
    all_rows = _tasks_with_relations(ctx, project_id=project.id)
    for task, _ in all_rows:
        for d in task.dependencies:
            if d.depends_on.status != "done":
                dependents[str(d.depends_on_task_id)] = dependents.get(str(d.depends_on_task_id), 0) + 1
    scored = []
    for task, proj in rows:
        if task.status == "done":
            continue
        score = PRIORITY_WEIGHT.get(task.priority, 10)
        reasons = [f"{task.priority} priority"]
        if task.due_date:
            days = (task.due_date - today).days
            if days < 0:
                score += 25
                reasons.append(f"overdue by {abs(days)} day(s)")
            elif days <= 2:
                score += 15
                reasons.append(f"due in {days} day(s)")
            elif days <= 7:
                score += 8
                reasons.append(f"due in {days} day(s)")
        blocking = dependents.get(str(task.id), 0)
        if blocking:
            score += min(12 * blocking, 24)
            reasons.append(f"unblocks {blocking} other task(s)")
        if task.is_critical:
            score += 15
            reasons.append("marked critical")
        if task.status == "in_progress":
            score += 5
            reasons.append("already in progress")
        if task.assignee_id is None:
            score += 3
            reasons.append("unassigned")
        scored.append(
            {
                "task_id": str(task.id),
                "title": task.title,
                "status": task.status,
                "priority": task.priority,
                "assignee": task.assignee.full_name if task.assignee else None,
                "due_date": task.due_date.isoformat() if task.due_date else None,
                "score": score,
                "reasons": reasons,
            }
        )
    scored.sort(key=lambda x: x["score"], reverse=True)
    top = scored[: args.limit]
    data = {
        "project": {"id": str(project.id), "name": project.name},
        "method": "Deterministic heuristic score from priority, due date, blocking impact and critical flag. Not an AI prediction.",
        "ranked_tasks": top,
    }
    summary = "Priority ranking: " + ", ".join(f"{i + 1}. {t['title']} ({t['score']})" for i, t in enumerate(top[:4])) if top else "No open tasks to prioritize"
    return data, summary


# ---------------------------------------------------------------- generate_project_report
class ReportArgs(_Args):
    project_id: uuid.UUID | None = Field(default=None, description="Internal project id. Prefer project_name.")
    project_name: str | None = Field(default=None, max_length=200, description="Project name or key. The backend resolves it to a project id inside the workspace.")


def generate_project_report(ctx: ToolContext, args: ReportArgs):
    project = _project(ctx, args.project_id)
    assert project is not None
    tasks = load_project_tasks(ctx.db, ctx.workspace_id, project.id)
    assessment = compute_deterministic_assessment(project, tasks)
    today = clock.today()
    by_status: dict[str, int] = {}
    by_priority: dict[str, int] = {}
    for t in tasks:
        by_status[t.status] = by_status.get(t.status, 0) + 1
        by_priority[t.priority] = by_priority.get(t.priority, 0) + 1
    upcoming = []
    for t in tasks:
        if t.status != "done" and t.due_date and today <= t.due_date <= today + timedelta(days=7):
            upcoming.append(
                {"title": t.title, "due_date": t.due_date.isoformat(), "days_left": (t.due_date - today).days, "assignee": t.assignee.full_name if t.assignee else None}
            )
    upcoming.sort(key=lambda x: x["days_left"])
    summary_text = deterministic_summary(project.name, assessment)
    ctx.db.add(
        AgentMemory(
            workspace_id=ctx.workspace_id,
            user_id=ctx.user_id,
            project_id=project.id,
            kind="project_context",
            content=f"[{today.isoformat()}] {summary_text}",
            source="report",
        )
    )
    ctx.db.commit()
    data = {
        "project": {"id": str(project.id), "name": project.name, "status": project.status, "due_date": project.due_date.isoformat() if project.due_date else None},
        "generated_at": today.isoformat(),
        "risk_level": assessment["risk_level"],
        "risk_score": assessment["score"],
        "metrics": assessment["metrics"],
        "findings": assessment["findings"],
        "tasks_by_status": by_status,
        "tasks_by_priority": by_priority,
        "upcoming_deadlines": upcoming[:10],
        "deterministic_summary": summary_text,
        "note": "Metrics are calculated from stored task data. Risk level is a rule-based score, not a prediction.",
    }
    summary = f"Report data for {project.name}: {assessment['metrics']['completion_percentage']}% complete, risk {assessment['risk_level']}, {len(assessment['findings'])} finding(s)"
    return data, summary
