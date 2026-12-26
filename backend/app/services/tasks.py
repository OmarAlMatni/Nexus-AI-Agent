from collections import defaultdict
from datetime import date, datetime, timezone
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError, ValidationAppError
from app.models import Comment, Project, Task, TaskDependency, User, WorkspaceMember
from app.schemas.task import (
    CommentCreate,
    CommentOut,
    DependencyTaskOut,
    TaskCreate,
    TaskDetailOut,
    TaskOut,
    TaskUpdate,
)
from app.services.activity import log_activity
from app.services.projects import get_project_row, serialize_project


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _today() -> date:
    return _now().date()


def ensure_workspace_user(db: Session, workspace_id: uuid.UUID, user_id: uuid.UUID) -> User:
    user = db.scalar(
        select(User).join(WorkspaceMember, WorkspaceMember.user_id == User.id).where(
            WorkspaceMember.workspace_id == workspace_id, User.id == user_id
        )
    )
    if user is None:
        raise ValidationAppError("User is not a member of this workspace")
    return user


def get_task_row(db: Session, workspace_id: uuid.UUID, task_id: uuid.UUID) -> Task:
    task = db.scalar(select(Task).where(Task.id == task_id, Task.workspace_id == workspace_id))
    if task is None:
        raise NotFoundError("Task not found")
    return task


def _dependency_edges(db: Session, workspace_id: uuid.UUID) -> list[tuple[uuid.UUID, uuid.UUID]]:
    rows = db.execute(
        select(TaskDependency.task_id, TaskDependency.depends_on_task_id)
        .join(Task, Task.id == TaskDependency.task_id)
        .where(Task.workspace_id == workspace_id)
    ).all()
    return [(a, b) for a, b in rows]


def detect_cycle(edges: list[tuple[uuid.UUID, uuid.UUID]], task_id: uuid.UUID, depends_on_id: uuid.UUID) -> bool:
    """True if adding task -> depends_on creates a cycle (depends_on already depends, directly or not, on task)."""
    if task_id == depends_on_id:
        return True
    graph: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for a, b in edges:
        graph[a].append(b)
    stack = [depends_on_id]
    seen: set[uuid.UUID] = set()
    while stack:
        node = stack.pop()
        if node == task_id:
            return True
        if node in seen:
            continue
        seen.add(node)
        stack.extend(graph.get(node, []))
    return False


def validate_dependency(db: Session, workspace_id: uuid.UUID, task: Task, depends_on_id: uuid.UUID) -> None:
    if depends_on_id == task.id:
        raise ValidationAppError("A task cannot depend on itself")
    dep = db.scalar(select(Task).where(Task.id == depends_on_id, Task.workspace_id == workspace_id))
    if dep is None:
        raise ValidationAppError("Dependency task not found in this workspace")
    if dep.project_id != task.project_id:
        raise ValidationAppError("Dependencies must be in the same project")
    if detect_cycle(_dependency_edges(db, workspace_id), task.id, depends_on_id):
        raise ConflictError(
            "This dependency would create a circular dependency",
            details={"task_id": str(task.id), "depends_on_task_id": str(depends_on_id)},
        )
    exists = db.scalar(
        select(TaskDependency.id).where(TaskDependency.task_id == task.id, TaskDependency.depends_on_task_id == depends_on_id)
    )
    if exists:
        raise ConflictError("This dependency already exists")


def _serialize(db: Session, tasks: list[Task]) -> list[TaskOut]:
    if not tasks:
        return []
    task_ids = [t.id for t in tasks]
    deps = db.execute(
        select(TaskDependency.task_id, TaskDependency.depends_on_task_id, Task).join(
            Task, Task.id == TaskDependency.depends_on_task_id
        ).where(TaskDependency.task_id.in_(task_ids))
    ).all()
    deps_by_task: dict[uuid.UUID, list[tuple[Task, str | None]]] = defaultdict(list)
    for task_id, _dep_id, dep_task in deps:
        deps_by_task[task_id].append((dep_task, dep_task.assignee.full_name if dep_task.assignee else None))
    comment_counts_rows = db.execute(
        select(Comment.task_id, func.count(Comment.id)).where(Comment.task_id.in_(task_ids)).group_by(Comment.task_id)
    ).all()
    comment_counts = {tid: c for tid, c in comment_counts_rows}
    project_ids = {t.project_id for t in tasks}
    projects = {p.id: p for p in db.scalars(select(Project).where(Project.id.in_(project_ids))).all()}
    today = _today()

    out: list[TaskOut] = []
    for t in tasks:
        predecessors = deps_by_task.get(t.id, [])
        pred_outs = [
            DependencyTaskOut(
                id=d.id,
                title=d.title,
                status=d.status,
                priority=d.priority,
                assignee_name=name,
            )
            for d, name in predecessors
        ]
        blocked = [d for d in pred_outs if d.status != "done"] if t.status != "done" else []
        project = projects.get(t.project_id)
        out.append(
            TaskOut(
                id=t.id,
                workspace_id=t.workspace_id,
                project_id=t.project_id,
                project_name=project.name if project else None,
                project_key=project.key if project else None,
                project_color=project.color if project else None,
                title=t.title,
                description=t.description,
                status=t.status,
                priority=t.priority,
                assignee_id=t.assignee_id,
                assignee_name=t.assignee.full_name if t.assignee else None,
                assignee_color=t.assignee.avatar_color if t.assignee else None,
                reporter_id=t.reporter_id,
                due_date=t.due_date,
                position=t.position,
                is_critical=t.is_critical,
                completed_at=t.completed_at,
                created_at=t.created_at,
                updated_at=t.updated_at,
                is_overdue=bool(t.status != "done" and t.due_date and t.due_date < today),
                is_blocked=bool(blocked),
                blocked_by=blocked,
                depends_on=pred_outs,
                comment_count=comment_counts.get(t.id, 0),
            )
        )
    return out


def list_project_tasks(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID) -> list[TaskOut]:
    get_project_row(db, workspace_id, project_id)
    tasks = db.scalars(
        select(Task).where(Task.workspace_id == workspace_id, Task.project_id == project_id).order_by(Task.position.asc(), Task.created_at.asc())
    ).all()
    return _serialize(db, list(tasks))


def list_my_tasks(db: Session, workspace_id: uuid.UUID, user_id: uuid.UUID, include_done: bool = True) -> list[TaskOut]:
    stmt = select(Task).where(Task.workspace_id == workspace_id, Task.assignee_id == user_id)
    if not include_done:
        stmt = stmt.where(Task.status != "done")
    stmt = stmt.order_by(Task.due_date.asc().nulls_last(), Task.created_at.desc())
    return _serialize(db, list(db.scalars(stmt).all()))


def _next_position(db: Session, project_id: uuid.UUID, status: str) -> int:
    max_pos = db.scalar(select(func.max(Task.position)).where(Task.project_id == project_id, Task.status == status))
    return int(max_pos or 0) + 1


def create_task(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, actor: User, data: TaskCreate, source: str = "user", *, commit: bool = True) -> TaskOut:
    project = get_project_row(db, workspace_id, project_id)
    if project.status == "archived":
        raise ConflictError("Cannot add tasks to an archived project")
    if data.assignee_id is not None:
        ensure_workspace_user(db, workspace_id, data.assignee_id)
    task = Task(
        workspace_id=workspace_id,
        project_id=project_id,
        title=data.title.strip(),
        description=data.description,
        status=data.status,
        priority=data.priority,
        assignee_id=data.assignee_id,
        reporter_id=actor.id,
        due_date=data.due_date,
        is_critical=data.is_critical,
        position=_next_position(db, project_id, data.status),
        completed_at=_now() if data.status == "done" else None,
    )
    db.add(task)
    db.flush()
    seen: set[uuid.UUID] = set()
    for dep_id in data.depends_on:
        if dep_id in seen:
            continue
        seen.add(dep_id)
        validate_dependency(db, workspace_id, task, dep_id)
        db.add(TaskDependency(task_id=task.id, depends_on_task_id=dep_id))
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="task.created",
        entity_type="task",
        entity_id=task.id,
        metadata={"title": task.title, "project_id": str(project_id), "project_name": project.name, "source": source},
    )
    if commit:
        db.commit()
        db.refresh(task)
    else:
        db.flush()
    return _serialize(db, [task])[0]


def update_task(
    db: Session,
    workspace_id: uuid.UUID,
    task_id: uuid.UUID,
    actor: User | None,
    data: TaskUpdate,
    *,
    source: str = "user",
    commit: bool = True,
) -> TaskOut:
    task = get_task_row(db, workspace_id, task_id)
    changes = data.model_dump(exclude_unset=True)
    dep_ids = changes.pop("depends_on", None) if "depends_on" in changes else None

    if "assignee_id" in changes and changes["assignee_id"] is not None:
        ensure_workspace_user(db, workspace_id, changes["assignee_id"])
    if changes.get("title"):
        changes["title"] = changes["title"].strip()

    status_changed = "status" in changes and changes["status"] != task.status
    if status_changed:
        new_status = changes["status"]
        if new_status == "done":
            # block completion while predecessors are unfinished
            deps = _dependency_edges(db, workspace_id)
            unfinished = [
                d for t_id, d in deps if t_id == task.id
            ]
            if unfinished:
                open_preds = db.scalars(
                    select(Task).where(Task.id.in_(unfinished), Task.status != "done")
                ).all()
                if open_preds:
                    raise ConflictError(
                        "Task is blocked by unfinished dependencies: " + ", ".join(p.title for p in open_preds),
                        details={"blocked_by": [str(p.id) for p in open_preds]},
                    )
            task.completed_at = _now()
        elif task.status == "done":
            task.completed_at = None
        if "position" not in changes:
            changes["position"] = _next_position(db, task.project_id, new_status)

    for field, value in changes.items():
        setattr(task, field, value)

    if dep_ids is not None:
        current = {
            d for (d,) in db.execute(select(TaskDependency.depends_on_task_id).where(TaskDependency.task_id == task.id)).all()
        }
        wanted = set(dep_ids)
        for remove_id in current - wanted:
            dep_row = db.scalar(
                select(TaskDependency).where(TaskDependency.task_id == task.id, TaskDependency.depends_on_task_id == remove_id)
            )
            if dep_row:
                db.delete(dep_row)
        db.flush()
        for add_id in wanted - current:
            validate_dependency(db, workspace_id, task, add_id)
            db.add(TaskDependency(task_id=task.id, depends_on_task_id=add_id))

    # Field changes rely on Task.updated_at onupdate=func.now(). A dependency-only
    # change does not mark the task row dirty, so touch it explicitly.
    if not changes and dep_ids is not None:
        task.updated_at = func.now()
    summary_changes = {
        k: (str(v) if isinstance(v, uuid.UUID) else v.isoformat() if isinstance(v, (date, datetime)) else v)
        for k, v in changes.items()
        if k not in ("description", "position")
    }
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id if actor else None,
        action="task.updated",
        entity_type="task",
        entity_id=task.id,
        metadata={"title": task.title, "project_id": str(task.project_id), "changes": summary_changes, "source": source, "task_title": task.title},
    )
    if commit:
        db.commit()
        db.refresh(task)
    else:
        db.flush()
    return _serialize(db, [task])[0]


def delete_task(db: Session, workspace_id: uuid.UUID, task_id: uuid.UUID, actor: User) -> None:
    task = get_task_row(db, workspace_id, task_id)
    project = db.get(Project, task.project_id)
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="task.deleted",
        entity_type="task",
        entity_id=task.id,
        metadata={"title": task.title, "project_id": str(task.project_id), "project_name": project.name if project else None},
    )
    db.delete(task)
    db.commit()


def add_dependency(db: Session, workspace_id: uuid.UUID, task_id: uuid.UUID, depends_on_id: uuid.UUID, actor: User) -> TaskOut:
    task = get_task_row(db, workspace_id, task_id)
    validate_dependency(db, workspace_id, task, depends_on_id)
    db.add(TaskDependency(task_id=task.id, depends_on_task_id=depends_on_id))
    # No task column changed, so onupdate will not fire: touch with the database clock.
    task.updated_at = func.now()
    dep = db.get(Task, depends_on_id)
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="task.dependency_added",
        entity_type="task",
        entity_id=task.id,
        metadata={"title": task.title, "project_id": str(task.project_id), "depends_on": dep.title if dep else ""},
    )
    db.commit()
    db.refresh(task)
    return _serialize(db, [task])[0]


def remove_dependency(db: Session, workspace_id: uuid.UUID, task_id: uuid.UUID, depends_on_id: uuid.UUID, actor: User) -> TaskOut:
    task = get_task_row(db, workspace_id, task_id)
    dep_row = db.scalar(
        select(TaskDependency).where(TaskDependency.task_id == task.id, TaskDependency.depends_on_task_id == depends_on_id)
    )
    if dep_row is None:
        raise NotFoundError("Dependency not found")
    db.delete(dep_row)
    # No task column changed, so onupdate will not fire: touch with the database clock.
    task.updated_at = func.now()
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="task.dependency_removed",
        entity_type="task",
        entity_id=task.id,
        metadata={"title": task.title, "project_id": str(task.project_id)},
    )
    db.commit()
    db.refresh(task)
    return _serialize(db, [task])[0]


def _comment_out(c: Comment) -> CommentOut:
    return CommentOut(
        id=c.id,
        task_id=c.task_id,
        author_id=c.author_id,
        author_name=c.author.full_name if c.author else "Unknown",
        author_color=c.author.avatar_color if c.author else "#7465F5",
        body=c.body,
        created_at=c.created_at,
        updated_at=c.updated_at,
    )


def list_comments(db: Session, workspace_id: uuid.UUID, task_id: uuid.UUID) -> list[CommentOut]:
    task = get_task_row(db, workspace_id, task_id)
    comments = db.scalars(select(Comment).where(Comment.task_id == task.id).order_by(Comment.created_at.asc())).all()
    return [_comment_out(c) for c in comments]


def add_comment(db: Session, workspace_id: uuid.UUID, task_id: uuid.UUID, actor: User, data: CommentCreate) -> CommentOut:
    task = get_task_row(db, workspace_id, task_id)
    body = data.body.strip()
    if not body:
        raise ValidationAppError("Comment cannot be empty")
    comment = Comment(task_id=task.id, author_id=actor.id, body=body)
    db.add(comment)
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="task.comment_added",
        entity_type="task",
        entity_id=task.id,
        metadata={"title": task.title, "project_id": str(task.project_id), "excerpt": body[:120]},
    )
    db.commit()
    db.refresh(comment)
    comment.author = actor
    return _comment_out(comment)


def get_task_detail(db: Session, workspace_id: uuid.UUID, task_id: uuid.UUID) -> TaskDetailOut:
    task = get_task_row(db, workspace_id, task_id)
    base = _serialize(db, [task])[0]
    comments = [_comment_out(c) for c in db.scalars(select(Comment).where(Comment.task_id == task.id).order_by(Comment.created_at.asc())).all()]
    return TaskDetailOut(**base.model_dump(), comments=comments)


def get_project_activity(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, limit: int = 40):
    from app.services.activity import list_activity

    get_project_row(db, workspace_id, project_id)
    return list_activity(db, workspace_id, limit=limit, entity_type="project", entity_id=project_id)


def serialize_project_tasks(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID) -> list[TaskOut]:
    return list_project_tasks(db, workspace_id, project_id)
