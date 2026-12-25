import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

ProjectStatus = Literal["planning", "active", "on_hold", "completed", "archived"]
Priority = Literal["low", "medium", "high", "urgent"]


class ProjectCreate(BaseModel):
    name: str = Field(min_length=2, max_length=140)
    key: str | None = Field(default=None, min_length=2, max_length=10)
    description: str | None = Field(default=None, max_length=4000)
    status: ProjectStatus = "active"
    priority: Priority = "medium"
    color: str = Field(default="#7465F5", pattern=r"^#[0-9A-Fa-f]{6}$")
    start_date: date | None = None
    due_date: date | None = None
    member_ids: list[uuid.UUID] = []

    @field_validator("key")
    @classmethod
    def normalize_key(cls, v: str | None) -> str | None:
        if v is None:
            return v
        cleaned = "".join(ch for ch in v.upper() if ch.isalnum())
        if len(cleaned) < 2:
            raise ValueError("Project key must contain at least 2 letters or digits")
        return cleaned

    @field_validator("due_date")
    @classmethod
    def due_after_start(cls, v: date | None, info):
        start = info.data.get("start_date")
        if v and start and v < start:
            raise ValueError("Due date must be on or after the start date")
        return v


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=140)
    description: str | None = Field(default=None, max_length=4000)
    status: ProjectStatus | None = None
    priority: Priority | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    start_date: date | None = None
    due_date: date | None = None


class ProjectMemberOut(BaseModel):
    user_id: uuid.UUID
    full_name: str
    email: str
    avatar_color: str
    open_tasks: int = 0


class ProjectOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    name: str
    key: str
    description: str | None
    status: str
    priority: str
    color: str
    start_date: date | None
    due_date: date | None
    archived_at: datetime | None
    created_by: uuid.UUID
    created_at: datetime
    updated_at: datetime
    total_tasks: int = 0
    completed_tasks: int = 0
    overdue_tasks: int = 0
    progress: float = 0.0
    risk_level: str | None = None
    members: list[ProjectMemberOut] = []


class ProjectMemberAdd(BaseModel):
    user_id: uuid.UUID
