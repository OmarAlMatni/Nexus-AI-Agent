from datetime import datetime, timezone
import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError, ValidationAppError
from app.models import Project, ProjectMember, Task, User, Workspace, WorkspaceMember
from app.schemas.project import ProjectCreate, ProjectMemberOut, ProjectOut, ProjectUpdate
from app.services.activity import log_activity
from app.services.risk import assess_project


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "workspace"


def get_workspace(db: Session, workspace_id: uuid.UUID) -> Workspace:
    ws = db.get(Workspace, workspace_id)
    if ws is None:
        raise NotFoundError("Workspace not found")
    return ws


def ensure_member(db: Session, workspace_id: uuid.UUID, user_id: uuid.UUID) -> WorkspaceMember:
    member = db.scalar(
        select(WorkspaceMember).where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == user_id)
    )
    if member is None:
        raise NotFoundError("Member not found in workspace")
    return member


def create_workspace(db: Session, user: User, name: str, description: str | None = None) -> Workspace:
    base = _slugify(name)
    slug = base
    i = 2
    while db.scalar(select(Workspace.id).where(Workspace.slug == slug)):
        slug = f"{base}-{i}"
        i += 1
    ws = Workspace(name=name.strip(), slug=slug, description=description, created_by=user.id)
    db.add(ws)
    db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))
    log_activity(db, workspace_id=ws.id, actor_id=user.id, action="workspace.created", entity_type="workspace", entity_id=ws.id, metadata={"name": ws.name})
    return ws


def member_out(member: WorkspaceMember, user: User, open_tasks: int = 0) -> ProjectMemberOut:
    return ProjectMemberOut(
        user_id=user.id, full_name=user.full_name, email=user.email, avatar_color=user.avatar_color, open_tasks=open_tasks
    )


def get_project_row(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID) -> Project:
    project = db.scalar(select(Project).where(Project.id == project_id, Project.workspace_id == workspace_id))
    if project is None:
        raise NotFoundError("Project not found")
    return project


def _project_stats(db: Session, workspace_id: uuid.UUID, project_ids: list[uuid.UUID]) -> dict[uuid.UUID, dict]:
    if not project_ids:
        return {}
    today = datetime.now(timezone.utc).date()
    rows = db.execute(
        select(
            Task.project_id,
            func.count(Task.id),
            func.count(Task.id).filter(Task.status == "done"),
            func.count(Task.id).filter(Task.status != "done", Task.due_date.is_not(None), Task.due_date < today),
        )
        .where(Task.workspace_id == workspace_id, Task.project_id.in_(project_ids))
        .group_by(Task.project_id)
    ).all()
    return {pid: {"total": total, "completed": done, "overdue": overdue} for pid, total, done, overdue in rows}


def serialize_projects(db: Session, projects: list[Project], include_risk: bool = True) -> list[ProjectOut]:
    ids = [p.id for p in projects]
    if not ids:
        return []
    stats = _project_stats(db, projects[0].workspace_id, ids)
    members_rows = db.execute(
        select(ProjectMember.project_id, User, WorkspaceMember.role)
        .join(User, User.id == ProjectMember.user_id)
        .outerjoin(
            WorkspaceMember,
            (WorkspaceMember.user_id == ProjectMember.user_id) & (WorkspaceMember.workspace_id == projects[0].workspace_id),
        )
        .where(ProjectMember.project_id.in_(ids))
    ).all()
    open_counts_rows = db.execute(
        select(Task.assignee_id, func.count(Task.id))
        .where(Task.workspace_id == projects[0].workspace_id, Task.status != "done", Task.assignee_id.is_not(None))
        .group_by(Task.assignee_id)
    ).all()
    open_counts = {uid: count for uid, count in open_counts_rows}
    members_by_project: dict[uuid.UUID, list[ProjectMemberOut]] = {}
    for pid, user, _role in members_rows:
        members_by_project.setdefault(pid, []).append(
            ProjectMemberOut(
                user_id=user.id,
                full_name=user.full_name,
                email=user.email,
                avatar_color=user.avatar_color,
                open_tasks=open_counts.get(user.id, 0),
            )
        )

    out: list[ProjectOut] = []
    for p in projects:
        s = stats.get(p.id, {"total": 0, "completed": 0, "overdue": 0})
        progress = round(100.0 * s["completed"] / s["total"], 1) if s["total"] else 0.0
        risk_level = None
        if include_risk and p.status != "archived":
            risk_level = assess_project(db, p.workspace_id, p.id)["risk_level"]
        out.append(
            ProjectOut(
                id=p.id,
                workspace_id=p.workspace_id,
                name=p.name,
                key=p.key,
                description=p.description,
                status=p.status,
                priority=p.priority,
                color=p.color,
                start_date=p.start_date,
                due_date=p.due_date,
                archived_at=p.archived_at,
                created_by=p.created_by,
                created_at=p.created_at,
                updated_at=p.updated_at,
                total_tasks=s["total"],
                completed_tasks=s["completed"],
                overdue_tasks=s["overdue"],
                progress=progress,
                risk_level=risk_level,
                members=members_by_project.get(p.id, []),
            )
        )
    return out


def serialize_project(db: Session, project: Project) -> ProjectOut:
    return serialize_projects(db, [project])[0]


def list_projects(db: Session, workspace_id: uuid.UUID, *, include_archived: bool = True, status: str | None = None) -> list[ProjectOut]:
    stmt = select(Project).where(Project.workspace_id == workspace_id).order_by(Project.created_at.desc())
    if not include_archived and status is None:
        stmt = stmt.where(Project.status != "archived")
    if status:
        stmt = stmt.where(Project.status == status)
    return serialize_projects(db, list(db.scalars(stmt).all()))


def _unique_key(db: Session, workspace_id: uuid.UUID, name: str, given: str | None) -> str:
    base = (given or "".join(part[0] for part in re.split(r"\s+", name.strip()) if part) or name[:3]).upper()
    base = re.sub(r"[^A-Z0-9]", "", base)[:6] or "PRJ"
    if len(base) < 2:
        base = (base + "PRJ")[:3]
    key = base
    i = 2
    while db.scalar(select(Project.id).where(Project.workspace_id == workspace_id, Project.key == key)):
        key = f"{base[:4]}{i}"
        i += 1
    return key


def create_project(db: Session, workspace_id: uuid.UUID, user: User, data: ProjectCreate) -> ProjectOut:
    key = _unique_key(db, workspace_id, data.name, data.key)
    project = Project(
        workspace_id=workspace_id,
        name=data.name.strip(),
        key=key,
        description=data.description,
        status=data.status,
        priority=data.priority,
        color=data.color,
        start_date=data.start_date,
        due_date=data.due_date,
        created_by=user.id,
    )
    db.add(project)
    db.flush()
    member_ids = {user.id, *data.member_ids}
    for uid in member_ids:
        if uid == user.id or db.scalar(
            select(WorkspaceMember.id).where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == uid)
        ):
            db.add(ProjectMember(project_id=project.id, user_id=uid))
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=user.id,
        action="project.created",
        entity_type="project",
        entity_id=project.id,
        metadata={"name": project.name, "title": project.name, "key": project.key},
    )
    db.commit()
    db.refresh(project)
    return serialize_project(db, project)


def update_project(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, actor: User, data: ProjectUpdate) -> ProjectOut:
    project = get_project_row(db, workspace_id, project_id)
    changes = data.model_dump(exclude_unset=True)
    if changes.get("due_date") and changes.get("start_date") and changes["due_date"] < changes["start_date"]:
        raise ValidationAppError("Due date must be on or after the start date")
    if changes.get("due_date") and project.start_date and "start_date" not in changes and changes["due_date"] < project.start_date:
        raise ValidationAppError("Due date must be on or after the start date")
    if project.status == "archived" and changes.get("status") == "archived":
        pass
    for field, value in changes.items():
        if field == "name" and value:
            value = value.strip()
        setattr(project, field, value)
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="project.updated",
        entity_type="project",
        entity_id=project.id,
        metadata={"name": project.name, "title": project.name, "changes": sorted(changes.keys())},
    )
    db.commit()
    db.refresh(project)
    return serialize_project(db, project)


def archive_project(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, actor: User) -> ProjectOut:
    project = get_project_row(db, workspace_id, project_id)
    if project.status == "archived":
        raise ConflictError("Project is already archived")
    project.status = "archived"
    project.archived_at = datetime.now(timezone.utc)
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="project.archived",
        entity_type="project",
        entity_id=project.id,
        metadata={"name": project.name, "title": project.name},
    )
    db.commit()
    db.refresh(project)
    return serialize_project(db, project)


def restore_project(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, actor: User) -> ProjectOut:
    project = get_project_row(db, workspace_id, project_id)
    if project.status != "archived":
        raise ConflictError("Project is not archived")
    project.status = "active"
    project.archived_at = None
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="project.updated",
        entity_type="project",
        entity_id=project.id,
        metadata={"name": project.name, "title": project.name, "changes": ["status"]},
    )
    db.commit()
    db.refresh(project)
    return serialize_project(db, project)


def add_project_member(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, actor: User, user_id: uuid.UUID) -> ProjectOut:
    project = get_project_row(db, workspace_id, project_id)
    ensure_member(db, workspace_id, user_id)
    exists = db.scalar(select(ProjectMember).where(ProjectMember.project_id == project.id, ProjectMember.user_id == user_id))
    if exists:
        raise ConflictError("User is already a project member")
    db.add(ProjectMember(project_id=project.id, user_id=user_id))
    member_user = db.get(User, user_id)
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="project.member_added",
        entity_type="project",
        entity_id=project.id,
        metadata={"title": project.name, "name": project.name, "member_name": member_user.full_name if member_user else ""},
    )
    db.commit()
    db.refresh(project)
    return serialize_project(db, project)


def remove_project_member(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, actor: User, user_id: uuid.UUID) -> ProjectOut:
    project = get_project_row(db, workspace_id, project_id)
    membership = db.scalar(select(ProjectMember).where(ProjectMember.project_id == project.id, ProjectMember.user_id == user_id))
    if not membership:
        raise NotFoundError("Project member not found")
    if user_id == project.created_by:
        raise ConflictError("The project creator cannot be removed")
    db.delete(membership)
    member_user = db.get(User, user_id)
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="project.member_removed",
        entity_type="project",
        entity_id=project.id,
        metadata={"title": project.name, "name": project.name, "member_name": member_user.full_name if member_user else ""},
    )
    db.commit()
    db.refresh(project)
    return serialize_project(db, project)
