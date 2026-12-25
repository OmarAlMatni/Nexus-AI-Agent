import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_membership
from app.database.session import get_db
from app.models import User, WorkspaceMember
from app.schemas.common import MessageOut
from app.schemas.task import CommentCreate, CommentOut, DependencyCreate, TaskDetailOut, TaskOut, TaskUpdate
from app.services import tasks as task_service

router = APIRouter(prefix="/tasks", tags=["tasks"])


@router.get("", response_model=list[TaskOut])
def my_tasks(
    include_done: bool = Query(default=True),
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return task_service.list_my_tasks(db, member.workspace_id, user.id, include_done=include_done)


@router.get("/{task_id}", response_model=TaskDetailOut)
def get_task(task_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    return task_service.get_task_detail(db, member.workspace_id, task_id)


@router.patch("/{task_id}", response_model=TaskOut)
def update_task(
    task_id: uuid.UUID,
    data: TaskUpdate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return task_service.update_task(db, member.workspace_id, task_id, user, data)


@router.delete("/{task_id}", response_model=MessageOut)
def delete_task(
    task_id: uuid.UUID,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task_service.delete_task(db, member.workspace_id, task_id, user)
    return MessageOut(message="Task deleted")


@router.post("/{task_id}/dependencies", response_model=TaskOut)
def add_dependency(
    task_id: uuid.UUID,
    data: DependencyCreate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return task_service.add_dependency(db, member.workspace_id, task_id, data.depends_on_task_id, user)


@router.delete("/{task_id}/dependencies/{depends_on_task_id}", response_model=TaskOut)
def remove_dependency(
    task_id: uuid.UUID,
    depends_on_task_id: uuid.UUID,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return task_service.remove_dependency(db, member.workspace_id, task_id, depends_on_task_id, user)


@router.get("/{task_id}/comments", response_model=list[CommentOut])
def list_comments(task_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    return task_service.list_comments(db, member.workspace_id, task_id)


@router.post("/{task_id}/comments", response_model=CommentOut, status_code=201)
def add_comment(
    task_id: uuid.UUID,
    data: CommentCreate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return task_service.add_comment(db, member.workspace_id, task_id, user, data)
