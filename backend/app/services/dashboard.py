from datetime import date, datetime, timedelta, timezone
import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Project, Task, User, WorkspaceMember
from app.schemas.dashboard import (
    DashboardOut,
    DashboardTotals,
    ProjectProgressPoint,
    UpcomingDeadline,
    WorkloadPoint,
)
from app.services.activity import list_activity
from app.services.risk import assess_project

SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}


def _capacity(open_tasks: int, avg: float) -> str:
    if open_tasks == 0:
        return "idle"
    if avg and open_tasks >= max(2 * avg, 4):
        return "overloaded"
    if open_tasks > avg + 1:
        return "high"
    return "balanced"


def _workload(db: Session, workspace_id: uuid.UUID, project_ids: list[uuid.UUID]) -> list[WorkloadPoint]:
    members = db.execute(
        select(User).join(WorkspaceMember, WorkspaceMember.user_id == User.id).where(WorkspaceMember.workspace_id == workspace_id).order_by(User.full_name.asc())
    ).scalars().all()
    points: list[tuple[User, dict[str, int]]] = []
    for user in members:
        stats = {"open": 0, "in_progress": 0, "overdue": 0, "completed": 0}
        if project_ids:
            rows = db.execute(
                select(Task.status, Task.due_date).where(Task.workspace_id == workspace_id, Task.assignee_id == user.id, Task.project_id.in_(project_ids))
            ).all()
            today = datetime.now(timezone.utc).date()
            for status, due in rows:
                if status == "done":
                    stats["completed"] += 1
                    continue
                stats["open"] += 1
                if status == "in_progress":
                    stats["in_progress"] += 1
                if due is not None and due < today:
                    stats["overdue"] += 1
        points.append((user, stats))
    open_counts = [s["open"] for _, s in points if s["open"] > 0]
    avg = sum(open_counts) / len(open_counts) if open_counts else 0.0
    return [
        WorkloadPoint(
            user_id=user.id,
            name=user.full_name,
            color=user.avatar_color,
            open_tasks=stats["open"],
            in_progress=stats["in_progress"],
            overdue=stats["overdue"],
            completed=stats["completed"],
            capacity_state=_capacity(stats["open"], avg),
        )
        for user, stats in points
    ]


def _ai_insight_summary(insights: list[dict[str, Any]]) -> str | None:
    from app.agents import llm, prompts
    import json

    if not insights or not llm.llm_enabled():
        return None
    try:
        system = (
            "You write 2 to 3 short sentences of project portfolio insights for a dashboard. "
            "Use only the provided findings. No predictions, no probabilities, no invented facts. Plain text."
        )
        payload = json.dumps(insights, default=str)
        return llm.text_call(system, prompts.wrap_untrusted(payload)).strip() or None
    except Exception:
        return None


def get_dashboard(db: Session, workspace_id: uuid.UUID) -> DashboardOut:
    today = datetime.now(timezone.utc).date()
    all_projects = list(db.scalars(select(Project).where(Project.workspace_id == workspace_id).order_by(Project.created_at.desc())).all())
    active_projects = [p for p in all_projects if p.status in ("planning", "active", "on_hold")]
    active_ids = [p.id for p in active_projects]

    tasks: list[Task] = []
    if active_ids:
        tasks = list(db.scalars(select(Task).where(Task.workspace_id == workspace_id, Task.project_id.in_(active_ids))).all())
    total_tasks = len(tasks)
    completed = [t for t in tasks if t.status == "done"]
    open_tasks = [t for t in tasks if t.status != "done"]
    overdue = [t for t in open_tasks if t.due_date is not None and t.due_date < today]
    in_progress = [t for t in open_tasks if t.status == "in_progress"]
    unassigned = [t for t in open_tasks if t.assignee_id is None]
    week_ago = datetime.now(timezone.utc) - timedelta(days=7)
    completed_week = [t for t in completed if t.completed_at is not None and t.completed_at >= week_ago]

    totals = DashboardTotals(
        active_projects=sum(1 for p in all_projects if p.status == "active"),
        total_projects=len([p for p in all_projects if p.status != "archived"]),
        total_tasks=total_tasks,
        completed_tasks=len(completed),
        overdue_tasks=len(overdue),
        in_progress_tasks=len(in_progress),
        unassigned_tasks=len(unassigned),
        completion_percentage=round(100.0 * len(completed) / total_tasks, 1) if total_tasks else 0.0,
        tasks_completed_this_week=len(completed_week),
    )

    # per-project progress + insights
    project_points: list[ProjectProgressPoint] = []
    insights: list[dict[str, Any]] = []
    for p in active_projects:
        p_tasks = [t for t in tasks if t.project_id == p.id]
        p_done = sum(1 for t in p_tasks if t.status == "done")
        assessment = assess_project(db, workspace_id, p.id, today=today)
        project_points.append(
            ProjectProgressPoint(
                project_id=p.id,
                name=p.name,
                color=p.color,
                total=len(p_tasks),
                completed=p_done,
                progress=round(100.0 * p_done / len(p_tasks), 1) if p_tasks else 0.0,
                risk_level=assessment["risk_level"],
            )
        )
        for f in assessment["findings"]:
            insights.append(
                {
                    "project_id": str(p.id),
                    "project_name": p.name,
                    "project_color": p.color,
                    "risk_level": assessment["risk_level"],
                    "category": f["category"],
                    "severity": f["severity"],
                    "title": f["title"],
                    "evidence": f["evidence"][:2],
                    "recommended_next_step": f["recommended_next_step"],
                }
            )
    insights.sort(key=lambda i: (SEVERITY_ORDER.get(i["severity"], 9), i["title"]))
    insights = insights[:5]

    # upcoming deadlines
    upcoming_tasks = [
        t
        for t in open_tasks
        if t.due_date is not None and t.due_date <= today + timedelta(days=7)
    ]
    upcoming_tasks.sort(key=lambda t: t.due_date)
    project_by_id = {p.id: p for p in active_projects}
    user_ids = {t.assignee_id for t in upcoming_tasks if t.assignee_id}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()} if user_ids else {}
    upcoming = [
        UpcomingDeadline(
            task_id=t.id,
            title=t.title,
            project_id=t.project_id,
            project_name=project_by_id[t.project_id].name if t.project_id in project_by_id else "",
            project_color=project_by_id[t.project_id].color if t.project_id in project_by_id else "#7465F5",
            due_date=t.due_date,
            days_left=(t.due_date - today).days,
            priority=t.priority,
            assignee_name=users[t.assignee_id].full_name if t.assignee_id in users else None,
            is_overdue=t.due_date < today,
        )
        for t in upcoming_tasks[:8]
    ]

    workload = _workload(db, workspace_id, active_ids)
    recent = list_activity(db, workspace_id, limit=8)
    ai_summary = _ai_insight_summary(insights)
    insights_payload: list[dict[str, Any]] = list(insights)
    if ai_summary:
        insights_payload.insert(0, {"category": "summary", "severity": "info", "title": ai_summary, "ai_generated": True})
    return DashboardOut(
        totals=totals,
        projects=project_points,
        upcoming_deadlines=upcoming,
        workload=workload,
        recent_activity=recent,
        insights=insights_payload,
        insights_source="ai" if ai_summary else "rules",
        ai_generated=bool(ai_summary),
    )


def portfolio_report(db: Session, workspace_id: uuid.UUID) -> dict[str, Any]:
    today = datetime.now(timezone.utc).date()
    projects = list(
        db.scalars(select(Project).where(Project.workspace_id == workspace_id, Project.status != "archived").order_by(Project.created_at.desc())).all()
    )
    rows: list[dict[str, Any]] = []
    findings: list[dict[str, Any]] = []
    risk_distribution = {"high": 0, "medium": 0, "low": 0}
    totals = {"tasks": 0, "completed": 0, "overdue": 0, "blocked": 0, "open": 0}
    for p in projects:
        a = assess_project(db, workspace_id, p.id, today=today)
        m = a["metrics"]
        risk_distribution[a["risk_level"]] = risk_distribution.get(a["risk_level"], 0) + 1
        totals["tasks"] += m["total_tasks"]
        totals["completed"] += m["completed_tasks"]
        totals["overdue"] += m["overdue_tasks"]
        totals["blocked"] += m["blocked_tasks"]
        totals["open"] += m["total_tasks"] - m["completed_tasks"]
        rows.append(
            {
                "project_id": str(p.id),
                "name": p.name,
                "key": p.key,
                "color": p.color,
                "status": p.status,
                "due_date": p.due_date.isoformat() if p.due_date else None,
                "days_until_due": m.get("days_until_due"),
                "total_tasks": m["total_tasks"],
                "completed_tasks": m["completed_tasks"],
                "overdue_tasks": m["overdue_tasks"],
                "blocked_tasks": m["blocked_tasks"],
                "completion_percentage": m["completion_percentage"],
                "risk_level": a["risk_level"],
                "risk_score": a["score"],
                "summary": a.get("summary") or "",
            }
        )
        for f in a["findings"]:
            findings.append({"project_id": str(p.id), "project_name": p.name, "project_color": p.color, **f})
    findings.sort(key=lambda f: SEVERITY_ORDER.get(f["severity"], 9))
    workload = _workload(db, workspace_id, [p.id for p in projects])
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "totals": {
            **totals,
            "projects": len(projects),
            "completion_percentage": round(100.0 * totals["completed"] / totals["tasks"], 1) if totals["tasks"] else 0.0,
        },
        "risk_distribution": risk_distribution,
        "projects": rows,
        "findings": findings[:20],
        "workload": [w.model_dump(mode="json") for w in workload],
        "method_note": "All metrics are calculated from stored task data. Risk levels come from a deterministic rules engine, not from a predictive model.",
    }
