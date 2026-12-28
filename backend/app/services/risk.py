"""Deterministic project risk engine.

All numbers here are computed from database rows. No LLM is involved.
The LLM (see agents) only explains these findings in natural language.
"""
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core import clock
from app.models import Project, Task, TaskDependency

SEVERITY_WEIGHT = {"critical": 30, "high": 20, "medium": 10, "low": 5}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class Metrics:
    total_tasks: int = 0
    completed_tasks: int = 0
    completion_percentage: float = 0.0
    overdue_tasks: int = 0
    blocked_tasks: int = 0
    approaching_tasks: int = 0
    in_progress_tasks: int = 0
    unassigned_open_tasks: int = 0
    critical_open_tasks: int = 0
    days_until_due: int | None = None
    project_due_date: str | None = None
    workload: list[dict[str, Any]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        data = self.__dict__.copy()
        data["workload"] = self.workload
        return data


@dataclass
class Finding:
    category: str
    severity: str
    title: str
    evidence: list[str]
    affected_task_ids: list[str]
    recommended_next_step: str

    def as_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


def load_project_tasks(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID) -> list[Task]:
    stmt = (
        select(Task)
        .options(selectinload(Task.dependencies), selectinload(Task.assignee))
        .where(Task.workspace_id == workspace_id, Task.project_id == project_id)
        .order_by(Task.position.asc(), Task.created_at.asc())
    )
    return list(db.scalars(stmt).unique().all())


def compute_deterministic_assessment(
    project: Project,
    tasks: list[Task],
    today: date | None = None,
) -> dict[str, Any]:
    """Pure function: project + tasks -> metrics, findings, risk level, score."""
    today = today or clock.today()
    now = _utcnow()
    metrics = Metrics()

    task_map = {str(t.id): t for t in tasks}
    done_ids = {str(t.id) for t in tasks if t.status == "done"}

    metrics.total_tasks = len(tasks)
    metrics.completed_tasks = len(done_ids)
    metrics.completion_percentage = round(100.0 * metrics.completed_tasks / metrics.total_tasks, 1) if tasks else 0.0

    open_tasks = [t for t in tasks if t.status != "done"]
    metrics.in_progress_tasks = sum(1 for t in tasks if t.status == "in_progress")
    metrics.unassigned_open_tasks = sum(1 for t in open_tasks if t.assignee_id is None)
    metrics.critical_open_tasks = sum(1 for t in open_tasks if t.is_critical)

    overdue = [t for t in open_tasks if t.due_date is not None and t.due_date < today]
    approaching = [
        t for t in open_tasks if t.due_date is not None and today <= t.due_date <= date.fromordinal(today.toordinal() + 3)
    ]
    metrics.overdue_tasks = len(overdue)
    metrics.approaching_tasks = len(approaching)

    blocked = []
    for t in open_tasks:
        if any(str(dep.depends_on_task_id) not in done_ids for dep in t.dependencies):
            blocked.append(t)
    metrics.blocked_tasks = len(blocked)

    if project.due_date:
        metrics.project_due_date = project.due_date.isoformat()
        metrics.days_until_due = (project.due_date - today).days

    # workload distribution: open tasks per assignee (workspace members with tasks)
    workload_map: dict[str, dict[str, Any]] = {}
    for t in tasks:
        if t.assignee_id is None:
            continue
        key = str(t.assignee_id)
        entry = workload_map.setdefault(
            key,
            {
                "user_id": key,
                "name": t.assignee.full_name if t.assignee else "Unknown",
                "open_tasks": 0,
                "in_progress": 0,
                "overdue": 0,
                "completed": 0,
            },
        )
        if t.status == "done":
            entry["completed"] += 1
        else:
            entry["open_tasks"] += 1
            if t.status == "in_progress":
                entry["in_progress"] += 1
            if t.due_date is not None and t.due_date < today:
                entry["overdue"] += 1
    metrics.workload = sorted(workload_map.values(), key=lambda w: w["open_tasks"], reverse=True)

    findings: list[Finding] = []

    if overdue:
        findings.append(
            Finding(
                category="overdue_tasks",
                severity="high" if len(overdue) >= 2 else "medium",
                title=f"{len(overdue)} overdue task{'s' if len(overdue) != 1 else ''}",
                evidence=[
                    f"“{t.title}” was due {t.due_date.isoformat() if t.due_date else 'unknown'} "
                    f"({(today - t.due_date).days} days ago)" if t.due_date else f"“{t.title}” is overdue"
                    for t in sorted(overdue, key=lambda x: x.due_date or today)[:5]
                ],
                affected_task_ids=[str(t.id) for t in overdue],
                recommended_next_step="Re-plan the overdue items: reduce scope, reassign, or move the due date with the owner.",
            )
        )

    if blocked:
        findings.append(
            Finding(
                category="blocked_dependencies",
                severity="high" if len(blocked) >= 3 else "medium",
                title=f"{len(blocked)} blocked task{'s' if len(blocked) != 1 else ''} waiting on dependencies",
                evidence=[
                    f"“{t.title}” waits on "
                    + ", ".join(
                        f"“{task_map[str(d.depends_on_task_id)].title}”"
                        for d in t.dependencies
                        if str(d.depends_on_task_id) in task_map and str(d.depends_on_task_id) not in done_ids
                    )
                    for t in blocked[:5]
                ],
                affected_task_ids=[str(t.id) for t in blocked],
                recommended_next_step="Prioritize the unfinished prerequisite tasks or remove unnecessary dependencies.",
            )
        )

    if approaching:
        findings.append(
            Finding(
                category="approaching_deadlines",
                severity="medium",
                title=f"{len(approaching)} task{'s' if len(approaching) != 1 else ''} due within 3 days",
                evidence=[
                    f"“{t.title}” is due {t.due_date.isoformat()} (in {(t.due_date - today).days} days)"
                    for t in sorted(approaching, key=lambda x: x.due_date or today)[:5]
                ],
                affected_task_ids=[str(t.id) for t in approaching],
                recommended_next_step="Confirm the owner and progress for these items today.",
            )
        )

    # workload imbalance
    active_workload = [w for w in metrics.workload if w["open_tasks"] > 0]
    if len(active_workload) >= 2:
        top = active_workload[0]
        avg = sum(w["open_tasks"] for w in active_workload) / len(active_workload)
        lowest = active_workload[-1]
        if top["open_tasks"] >= 4 and top["open_tasks"] >= 2 * avg:
            findings.append(
                Finding(
                    category="workload_imbalance",
                    severity="medium",
                    title=f"Workload concentrated on {top['name']}",
                    evidence=[
                        f"{top['name']} has {top['open_tasks']} open tasks vs a team average of {avg:.1f}",
                        f"Lowest loaded member: {lowest['name']} with {lowest['open_tasks']} open tasks",
                    ],
                    affected_task_ids=[],
                    recommended_next_step=f"Rebalance 1–2 open tasks from {top['name']} to a member with capacity.",
                )
            )

    if metrics.critical_open_tasks:
        critical_tasks = [t for t in open_tasks if t.is_critical]
        findings.append(
            Finding(
                category="critical_tasks_incomplete",
                severity="high" if len(critical_tasks) >= 3 else "medium",
                title=f"{len(critical_tasks)} critical task{'s' if len(critical_tasks) != 1 else ''} not completed",
                evidence=[
                    f"“{t.title}” ({t.status.replace('_', ' ')}{', due ' + t.due_date.isoformat() if t.due_date else ''})"
                    for t in critical_tasks[:5]
                ],
                affected_task_ids=[str(t.id) for t in critical_tasks],
                recommended_next_step="Give critical tasks a named owner and a date in the next 48 hours.",
            )
        )

    # milestone / project deadline risk
    if metrics.days_until_due is not None:
        if metrics.days_until_due < 0 and open_tasks:
            findings.append(
                Finding(
                    category="milestone_risk",
                    severity="critical",
                    title=f"Project deadline passed {abs(metrics.days_until_due)} day(s) ago with {len(open_tasks)} open task(s)",
                    evidence=[
                        f"Project due date: {metrics.project_due_date}",
                        f"Completion: {metrics.completion_percentage}% ({metrics.completed_tasks}/{metrics.total_tasks} tasks)",
                    ],
                    affected_task_ids=[str(t.id) for t in open_tasks[:10]],
                    recommended_next_step="Agree a revised deadline and highlight the remaining scope to stakeholders.",
                )
            )
        elif 0 <= metrics.days_until_due <= 7 and metrics.completion_percentage < 80 and open_tasks:
            findings.append(
                Finding(
                    category="milestone_risk",
                    severity="high",
                    title=f"Project deadline in {metrics.days_until_due} day(s) at {metrics.completion_percentage}% completion",
                    evidence=[
                        f"Project due date: {metrics.project_due_date}",
                        f"{len(open_tasks)} open task(s) remain, {metrics.overdue_tasks} already overdue",
                    ],
                    affected_task_ids=[str(t.id) for t in open_tasks[:10]],
                    recommended_next_step="Narrow the remaining scope to what can ship before the deadline.",
                )
            )

    score = sum(SEVERITY_WEIGHT.get(f.severity, 5) for f in findings)
    if any(f.severity == "critical" for f in findings) or score >= 60:
        risk_level = "high"
    elif score >= 25:
        risk_level = "medium"
    else:
        risk_level = "low"

    return {
        "risk_level": risk_level,
        "score": float(min(score, 100)),
        "metrics": metrics.as_dict(),
        "findings": [f.as_dict() for f in findings],
        "computed_at": now.isoformat(),
    }


def assess_project(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, today: date | None = None) -> dict[str, Any]:
    project = db.scalar(select(Project).where(Project.id == project_id, Project.workspace_id == workspace_id))
    if project is None:
        from app.core.errors import NotFoundError

        raise NotFoundError("Project not found")
    tasks = load_project_tasks(db, workspace_id, project_id)
    result = compute_deterministic_assessment(project, tasks, today=today)
    result["project_id"] = str(project.id)
    result["project_name"] = project.name
    return result


def deterministic_summary(project_name: str, assessment: dict[str, Any]) -> str:
    """Rule-based summary, built only from computed data."""
    m = assessment["metrics"]
    level = assessment["risk_level"]
    lines = [
        f"{project_name} is at {level} risk (score {assessment['score']:.0f}/100) with "
        f"{m['completion_percentage']}% of tasks done ({m['completed_tasks']}/{m['total_tasks']})."
    ]
    if m["overdue_tasks"]:
        lines.append(f"{m['overdue_tasks']} task(s) are overdue.")
    if m["blocked_tasks"]:
        lines.append(f"{m['blocked_tasks']} task(s) are blocked by unfinished dependencies.")
    if m["approaching_tasks"]:
        lines.append(f"{m['approaching_tasks']} task(s) are due within 3 days.")
    if m["critical_open_tasks"]:
        lines.append(f"{m['critical_open_tasks']} critical task(s) are still open.")
    if m["days_until_due"] is not None:
        if m["days_until_due"] < 0:
            lines.append(f"The project deadline passed {abs(m['days_until_due'])} day(s) ago.")
        else:
            lines.append(f"The project deadline is in {m['days_until_due']} day(s).")
    if not assessment["findings"]:
        lines.append("No risk findings were detected by the current checks.")
    elif assessment["findings"]:
        top = assessment["findings"][0]
        lines.append(f"Top recommended step: {top['recommended_next_step']}")
    return " ".join(lines)
