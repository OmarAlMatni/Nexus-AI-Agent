import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_membership
from app.database.session import get_db
from app.models import User, WorkspaceMember
from app.schemas.project import ProjectCreate, ProjectMemberAdd, ProjectOut, ProjectUpdate
from app.schemas.task import TaskCreate, TaskOut
from app.services import projects as project_service
from app.services import tasks as task_service

router = APIRouter(prefix="/projects", tags=["projects"])


@router.get("", response_model=list[ProjectOut])
def list_projects(
    include_archived: bool = Query(default=True),
    status: str | None = Query(default=None),
    member: WorkspaceMember = Depends(get_membership),
    db: Session = Depends(get_db),
):
    return project_service.list_projects(db, member.workspace_id, include_archived=include_archived, status=status)


@router.post("", response_model=ProjectOut, status_code=201)
def create_project(
    data: ProjectCreate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return project_service.create_project(db, member.workspace_id, user, data)


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    project = project_service.get_project_row(db, member.workspace_id, project_id)
    return project_service.serialize_project(db, project)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: uuid.UUID,
    data: ProjectUpdate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return project_service.update_project(db, member.workspace_id, project_id, user, data)


@router.delete("/{project_id}", response_model=ProjectOut)
def archive_project(
    project_id: uuid.UUID,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return project_service.archive_project(db, member.workspace_id, project_id, user)


@router.post("/{project_id}/restore", response_model=ProjectOut)
def restore_project(
    project_id: uuid.UUID,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return project_service.restore_project(db, member.workspace_id, project_id, user)


@router.post("/{project_id}/members", response_model=ProjectOut)
def add_member(
    project_id: uuid.UUID,
    data: ProjectMemberAdd,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return project_service.add_project_member(db, member.workspace_id, project_id, user, data.user_id)


@router.delete("/{project_id}/members/{user_id}", response_model=ProjectOut)
def remove_member(
    project_id: uuid.UUID,
    user_id: uuid.UUID,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return project_service.remove_project_member(db, member.workspace_id, project_id, user, user_id)


@router.get("/{project_id}/tasks", response_model=list[TaskOut])
def list_tasks(project_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    return task_service.list_project_tasks(db, member.workspace_id, project_id)


@router.post("/{project_id}/tasks", response_model=TaskOut, status_code=201)
def create_task(
    project_id: uuid.UUID,
    data: TaskCreate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return task_service.create_task(db, member.workspace_id, project_id, user, data)
