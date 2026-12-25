"""Notification feed built from real workspace data.

Sources:
- pending workspace invitations for the signed-in user
- open project monitor alerts
- deadline reminders for the user's open tasks and active projects
- tasks assigned to the user by the AI project manager (agent proposals)
- recently completed projects
"""
from datetime import date, datetime, time, timedelta, timezone
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog, MonitorAlert, Project, Task, User, Workspace, WorkspaceInvitation
from app.schemas.common import NotificationOut

ALERT_TITLES = {
    "overdue_tasks": "Overdue tasks alert",
    "blocked_dependencies": "Blocked work alert",
    "approaching_deadlines": "Approaching deadline alert",
    "workload_imbalance": "Workload alert",
    "critical_tasks_incomplete": "Critical tasks alert",
    "milestone_risk": "Milestone risk alert",
}


def _deadline_dt(d: date) -> datetime:
    return datetime.combine(d, time(hour=9), tzinfo=timezone.utc)


def _ts(dt: datetime) -> float:
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp()


def _days_label(days: int) -> str:
    if days < 0:
        n = abs(days)
        return f"Overdue by {n} day{'s' if n != 1 else ''}"
    if days == 0:
        return "Due today"
    return f"Due in {days} day{'s' if days != 1 else ''}"


def build_notifications(db: Session, user: User, workspace_id: uuid.UUID, limit: int = 60) -> list[NotificationOut]:
    today = datetime.now(timezone.utc).date()
    items: list[NotificationOut] = []

    # Pending workspace invitations for this email (from any workspace).
    inv_rows = db.execute(
        select(WorkspaceInvitation, Workspace.name, User.full_name)
        .join(Workspace, Workspace.id == WorkspaceInvitation.workspace_id)
        .outerjoin(User, User.id == WorkspaceInvitation.invited_by)
        .where(WorkspaceInvitation.email == user.email.lower(), WorkspaceInvitation.status == "pending")
        .order_by(WorkspaceInvitation.created_at.desc())
    ).all()
    for inv, ws_name, inviter_name in inv_rows:
        items.append(
            NotificationOut(
                id=f"invitation:{inv.id}",
                type="invitation",
                title=f"Invitation to join {ws_name}",
                message=f"{inviter_name or 'A workspace admin'} invited you to join “{ws_name}”. Accept or decline the request.",
                link="/notifications",
                severity="warning",
                created_at=inv.created_at,
                workspace_name=ws_name,
                invitation_id=inv.id,
                workspace_id=inv.workspace_id,
            )
        )

    # Open monitor alerts for projects in the active workspace.
    alert_rows = db.execute(
        select(MonitorAlert, Project.name)
        .join(Project, Project.id == MonitorAlert.project_id)
        .where(MonitorAlert.workspace_id == workspace_id, MonitorAlert.status == "open")
        .order_by(MonitorAlert.last_seen_at.desc())
        .limit(15)
    ).all()
    for alert, project_name in alert_rows:
        label = ALERT_TITLES.get(alert.category, f"{alert.category.replace('_', ' ').title()} alert")
        items.append(
            NotificationOut(
                id=f"alert:{alert.id}",
                type="alert",
                title=f"{project_name}: {label}",
                message=alert.message,
                link=f"/projects/{alert.project_id}",
                severity=alert.severity,
                created_at=alert.last_seen_at,
                project_id=alert.project_id,
            )
        )

    # Deadline reminders for the user's open tasks.
    task_horizon = today + timedelta(days=3)
    task_rows = db.execute(
        select(Task, Project.name)
        .join(Project, Project.id == Task.project_id)
        .where(
            Task.workspace_id == workspace_id,
            Task.assignee_id == user.id,
            Task.status != "done",
            Task.due_date.is_not(None),
            Task.due_date <= task_horizon,
            Project.status.notin_(("completed", "archived")),
        )
        .order_by(Task.due_date.desc())
        .limit(20)
    ).all()
    for task, project_name in task_rows:
        days = (task.due_date - today).days
        label = _days_label(days)
        if days < 0:
            title = f"Task overdue: {task.title}"
            severity = "high"
        elif days == 0:
            title = f"Task due today: {task.title}"
            severity = "high"
        else:
            title = f"Task deadline: {task.title}"
            severity = "medium"
        items.append(
            NotificationOut(
                id=f"task-deadline:{task.id}:{task.due_date.isoformat()}",
                type="task_deadline",
                title=title,
                message=f"{label} · {project_name} · Due {task.due_date.isoformat()}",
                link="/tasks",
                severity=severity,
                created_at=_deadline_dt(task.due_date),
                project_id=task.project_id,
                task_id=task.id,
            )
        )

    # Tasks assigned to this user by the AI project manager.
    agent_rows = db.execute(
        select(Task, Project.name, AuditLog.created_at)
        .join(Project, Project.id == Task.project_id)
        .join(
            AuditLog,
            (AuditLog.entity_id == Task.id)
            & (AuditLog.action == "task.created")
            & (AuditLog.workspace_id == workspace_id),
        )
        .where(
            Task.workspace_id == workspace_id,
            Task.assignee_id == user.id,
            AuditLog.metadata_["source"].astext == "agent",
        )
        .order_by(AuditLog.created_at.desc())
        .limit(10)
    ).all()
    for task, project_name, logged_at in agent_rows:
        items.append(
            NotificationOut(
                id=f"agent-task:{task.id}",
                type="agent_task",
                title="New task assigned by the project manager",
                message=f"The AI project manager created “{task.title}” for you in {project_name}.",
                link="/tasks",
                severity="info",
                created_at=logged_at or task.created_at,
                project_id=task.project_id,
                task_id=task.id,
            )
        )

    # Deadline reminders for active projects.
    project_horizon = today + timedelta(days=7)
    project_rows = db.scalars(
        select(Project)
        .where(
            Project.workspace_id == workspace_id,
            Project.status.in_(("planning", "active", "on_hold")),
            Project.due_date.is_not(None),
            Project.due_date <= project_horizon,
        )
        .order_by(Project.due_date.desc())
        .limit(20)
    ).all()
    for project in project_rows:
        days = (project.due_date - today).days
        label = _days_label(days)
        if days < 0:
            title = f"Project overdue: {project.name}"
            severity = "high"
        elif days == 0:
            title = f"Project due today: {project.name}"
            severity = "high"
        else:
            title = f"Project deadline soon: {project.name}"
            severity = "medium"
        items.append(
            NotificationOut(
                id=f"project-deadline:{project.id}:{project.due_date.isoformat()}",
                type="project_deadline",
                title=title,
                message=f"{label} · Due {project.due_date.isoformat()} · Status: {project.status.replace('_', ' ')}",
                link=f"/projects/{project.id}",
                severity=severity,
                created_at=_deadline_dt(project.due_date),
                project_id=project.id,
            )
        )

    # Completed projects.
    completed_rows = db.scalars(
        select(Project)
        .where(Project.workspace_id == workspace_id, Project.status == "completed")
        .order_by(Project.updated_at.desc())
        .limit(10)
    ).all()
    for project in completed_rows:
        items.append(
            NotificationOut(
                id=f"project-completed:{project.id}",
                type="project_completed",
                title=f"Project completed: {project.name}",
                message=f"“{project.name}” is now completed. Open the project to review the result.",
                link=f"/projects/{project.id}",
                severity="success",
                created_at=project.updated_at,
                project_id=project.id,
            )
        )

    items.sort(key=lambda n: _ts(n.created_at), reverse=True)
    return items[:limit]
