import uuid
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel


class DashboardTotals(BaseModel):
    active_projects: int
    total_projects: int
    total_tasks: int
    completed_tasks: int
    overdue_tasks: int
    in_progress_tasks: int
    unassigned_tasks: int
    completion_percentage: float
    tasks_completed_this_week: int


class ProjectProgressPoint(BaseModel):
    project_id: uuid.UUID
    name: str
    color: str
    total: int
    completed: int
    progress: float
    risk_level: str | None = None


class UpcomingDeadline(BaseModel):
    task_id: uuid.UUID
    title: str
    project_id: uuid.UUID
    project_name: str
    project_color: str
    due_date: date
    days_left: int
    priority: str
    assignee_name: str | None = None
    is_overdue: bool = False


class WorkloadPoint(BaseModel):
    user_id: uuid.UUID
    name: str
    color: str
    open_tasks: int
    in_progress: int
    overdue: int
    completed: int
    capacity_state: str  # balanced | high | low | idle


class ActivityItem(BaseModel):
    id: uuid.UUID
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    actor_name: str | None
    actor_color: str | None
    summary: str
    created_at: datetime
    metadata: dict[str, Any] = {}


class HealthFinding(BaseModel):
    category: str
    severity: str
    title: str
    evidence: list[str]
    affected_task_ids: list[uuid.UUID] = []
    recommended_next_step: str


class HealthOut(BaseModel):
    project_id: uuid.UUID
    risk_level: str
    score: float
    metrics: dict[str, Any]
    findings: list[HealthFinding]
    summary: str | None = None
    source: str = "rules"
    ai_generated: bool = False
    generated_at: datetime | None = None


class DashboardOut(BaseModel):
    totals: DashboardTotals
    projects: list[ProjectProgressPoint]
    upcoming_deadlines: list[UpcomingDeadline]
    workload: list[WorkloadPoint]
    recent_activity: list[ActivityItem]
    insights: list[dict[str, Any]]
    insights_source: str
    ai_generated: bool
