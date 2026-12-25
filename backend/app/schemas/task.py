import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

TaskStatus = Literal["backlog", "todo", "in_progress", "in_review", "done"]
TaskPriority = Literal["low", "medium", "high", "urgent"]


class TaskCreate(BaseModel):
    title: str = Field(min_length=2, max_length=240)
    description: str | None = Field(default=None, max_length=8000)
    status: TaskStatus = "todo"
    priority: TaskPriority = "medium"
    assignee_id: uuid.UUID | None = None
    due_date: date | None = None
    is_critical: bool = False
    depends_on: list[uuid.UUID] = []


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=240)
    description: str | None = Field(default=None, max_length=8000)
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    assignee_id: uuid.UUID | None = None
    due_date: date | None = None
    position: int | None = Field(default=None, ge=0)
    is_critical: bool | None = None
    depends_on: list[uuid.UUID] | None = None


class DependencyCreate(BaseModel):
    depends_on_task_id: uuid.UUID


class DependencyTaskOut(BaseModel):
    id: uuid.UUID
    title: str
    status: str
    priority: str
    assignee_name: str | None = None


class CommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


class CommentOut(BaseModel):
    id: uuid.UUID
    task_id: uuid.UUID
    author_id: uuid.UUID
    author_name: str
    author_color: str
    body: str
    created_at: datetime
    updated_at: datetime


class TaskOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID
    project_name: str | None = None
    project_key: str | None = None
    project_color: str | None = None
    title: str
    description: str | None
    status: str
    priority: str
    assignee_id: uuid.UUID | None
    assignee_name: str | None = None
    assignee_color: str | None = None
    reporter_id: uuid.UUID | None
    due_date: date | None
    position: int
    is_critical: bool
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    is_overdue: bool = False
    is_blocked: bool = False
    blocked_by: list[DependencyTaskOut] = []
    depends_on: list[DependencyTaskOut] = []
    comment_count: int = 0


class TaskDetailOut(TaskOut):
    comments: list[CommentOut] = []
