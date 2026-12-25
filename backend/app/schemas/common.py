import uuid
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserOut(ORMModel):
    id: uuid.UUID
    email: EmailStr
    full_name: str
    avatar_color: str
    preferences: dict[str, Any] = {}


class WorkspaceOut(ORMModel):
    id: uuid.UUID
    name: str
    slug: str
    description: str | None = None
    created_at: datetime


class WorkspaceMemberOut(BaseModel):
    user_id: uuid.UUID
    email: EmailStr
    full_name: str
    avatar_color: str
    role: str
    open_tasks: int = 0


class WorkspaceInvitationOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    workspace_name: str
    email: EmailStr
    role: str
    status: str
    invited_by_name: str | None = None
    created_at: datetime
    responded_at: datetime | None = None


class NotificationOut(BaseModel):
    id: str
    type: str
    title: str
    message: str
    link: str
    severity: str
    created_at: datetime
    workspace_name: str | None = None
    invitation_id: uuid.UUID | None = None
    workspace_id: uuid.UUID | None = None
    project_id: uuid.UUID | None = None
    task_id: uuid.UUID | None = None


class MessageOut(BaseModel):
    message: str


class PageMeta(BaseModel):
    total: int
