"""Consequential agent tools.

These tools are never executed by the LLM directly. The agent validates the
arguments, stores a structured proposal, and a human must approve it through the
REST API before `services.proposals` executes the change.
"""
from datetime import date
from typing import Any, Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.agents.tools.registry import ToolContext, ToolError
from app.models import AgentProposal, Project, Task, User, WorkspaceMember
from app.services import proposals as proposal_service


class _WriteArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


TaskStatusT = Literal["backlog", "todo", "in_progress", "in_review", "done"]
TaskPriorityT = Literal["low", "medium", "high", "urgent"]


class CreateTaskArgs(_WriteArgs):
    project_id: uuid.UUID | None = None
    title: str = Field(min_length=2, max_length=240)
    description: str | None = Field(default=None, max_length=4000)
    status: TaskStatusT = "todo"
    priority: TaskPriorityT = "medium"
    assignee_id: uuid.UUID | None = None
    due_date: date | None = None
    is_critical: bool = False


class UpdateTaskArgs(_WriteArgs):
    task_id: uuid.UUID
    title: str | None = Field(default=None, min_length=2, max_length=240)
    description: str | None = Field(default=None, max_length=4000)
    status: TaskStatusT | None = None
    priority: TaskPriorityT | None = None
    assignee_id: uuid.UUID | None = None
    due_date: date | None = None
    is_critical: bool | None = None

    @model_validator(mode="after")
    def at_least_one_change(self):
        fields = self.model_fields_set - {"task_id"}
        if not fields:
            raise ValueError("At least one field to update is required")
        return self


WRITE_TOOL_DESCRIPTIONS = {
    "create_task": "Propose creating a new task in a project (requires human approval).",
    "update_task": "Propose updating an existing task (requires human approval).",
}


def list_workspace_projects(ctx: ToolContext) -> list[Project]:
    return list(
        ctx.db.scalars(
            select(Project).where(Project.workspace_id == ctx.workspace_id, Project.status != "archived").order_by(Project.created_at.desc())
        ).all()
    )


def resolve_project(ctx: ToolContext, project_name: str | None = None, project_id: uuid.UUID | None = None) -> Project:
    projects = list_workspace_projects(ctx)
    if project_id is not None:
        for p in projects:
            if p.id == project_id:
                return p
        raise ToolError("Project not found in this workspace.")
    if project_name:
        needle = project_name.strip().lower()
        exact = [p for p in projects if p.name.lower() == needle or p.key.lower() == needle]
        if len(exact) == 1:
            return exact[0]
        partial = [p for p in projects if needle in p.name.lower()]
        if len(partial) == 1:
            return partial[0]
        if len(partial) > 1:
            raise ToolError("Several projects match that name: " + ", ".join(p.name for p in partial) + ". Please be more specific.")
        raise ToolError(
            "Project “" + project_name + "” was not found. Available projects: " + (", ".join(p.name for p in projects) or "none")
        )
    if ctx.project_id is not None:
        for p in projects:
            if p.id == ctx.project_id:
                return p
    if len(projects) == 1:
        return projects[0]
    if not projects:
        raise ToolError("There are no active projects in this workspace.")
    raise ToolError("More than one project exists. Please name the project for this action: " + ", ".join(p.name for p in projects))


def resolve_member(ctx: ToolContext, name: str) -> User:
    needle = name.strip().lower()
    members = [
        user
        for user, _ in ctx.db.execute(
            select(User, WorkspaceMember.role).join(WorkspaceMember, WorkspaceMember.user_id == User.id).where(WorkspaceMember.workspace_id == ctx.workspace_id)
        ).all()
    ]
    exact = [u for u in members if u.full_name.lower() == needle or u.email.lower() == needle]
    if len(exact) == 1:
        return exact[0]
    partial = [u for u in members if u.full_name.lower().startswith(needle) or needle in u.full_name.lower() or u.email.lower().split("@")[0] == needle]
    if len(partial) == 1:
        return partial[0]
    if len(partial) > 1:
        raise ToolError("More than one member matches “" + name + "”: " + ", ".join(u.full_name for u in partial))
    raise ToolError("No workspace member named “" + name + "”. Members: " + ", ".join(u.full_name for u in members))


def list_members(ctx: ToolContext) -> list[User]:
    return [
        user
        for user, _ in ctx.db.execute(
            select(User, WorkspaceMember.role).join(WorkspaceMember, WorkspaceMember.user_id == User.id).where(WorkspaceMember.workspace_id == ctx.workspace_id).order_by(User.full_name.asc())
        ).all()
    ]


def _task_row(ctx: ToolContext, task_id: uuid.UUID) -> Task:
    task = ctx.db.scalar(
        select(Task).options(selectinload(Task.assignee)).where(Task.id == task_id, Task.workspace_id == ctx.workspace_id)
    )
    if task is None:
        raise ToolError("Task not found in this workspace.")
    return task


def build_proposal(
    db: Session,
    *,
    ctx: ToolContext,
    tool_name: str,
    args: CreateTaskArgs | UpdateTaskArgs,
    explanation: str,
    run_id: uuid.UUID | None,
    conversation_id: uuid.UUID | None,
    actor_id: uuid.UUID,
) -> AgentProposal:
    if tool_name == "create_task":
        assert isinstance(args, CreateTaskArgs)
        project = resolve_project(ctx, project_id=args.project_id)
        if project.status == "archived":
            raise ToolError("Cannot add tasks to an archived project.")
        arguments: dict[str, Any] = {
            "project_id": str(project.id),
            "title": args.title.strip(),
            "description": args.description,
            "status": args.status,
            "priority": args.priority,
            "assignee_id": str(args.assignee_id) if args.assignee_id else None,
            "due_date": args.due_date.isoformat() if args.due_date else None,
            "is_critical": args.is_critical,
        }
        assignee_name = None
        if args.assignee_id:
            assignee = next((u for u in list_members(ctx) if u.id == args.assignee_id), None)
            if assignee is None:
                raise ToolError("The assignee is not a member of this workspace.")
            assignee_name = assignee.full_name
        proposed_values = {
            "project_name": project.name,
            "title": arguments["title"],
            "description": arguments["description"],
            "status": args.status,
            "priority": args.priority,
            "assignee": assignee_name,
            "due_date": arguments["due_date"],
            "is_critical": args.is_critical,
        }
        return proposal_service.create_proposal(
            db,
            workspace_id=ctx.workspace_id,
            project_id=project.id,
            run_id=run_id,
            conversation_id=conversation_id,
            actor_id=actor_id,
            tool_name="create_task",
            arguments=arguments,
            current_values={},
            proposed_values=proposed_values,
            explanation=explanation,
            expected_updated_at=None,
        )
    if tool_name == "update_task":
        assert isinstance(args, UpdateTaskArgs)
        task = _task_row(ctx, args.task_id)
        project = ctx.db.get(Project, task.project_id)
        provided = args.model_dump(exclude_unset=True, exclude={"task_id"})
        changes_args: dict[str, Any] = {}
        display_changes: dict[str, Any] = {}
        for field, value in provided.items():
            if field == "assignee_id":
                changes_args[field] = str(value) if value else None
                if value:
                    assignee = next((u for u in list_members(ctx) if u.id == value), None)
                    if assignee is None:
                        raise ToolError("The assignee is not a member of this workspace.")
                    display_changes["assignee"] = assignee.full_name
                else:
                    display_changes["assignee"] = "Unassigned"
            elif field == "due_date":
                changes_args[field] = value.isoformat() if value else None
                display_changes["due date"] = value.isoformat() if value else "None"
            elif field == "title":
                changes_args[field] = value.strip() if value else value
                display_changes["title"] = value.strip() if value else value
            else:
                changes_args[field] = value
                display_changes[field.replace("_", " ")] = value
        if not changes_args:
            raise ToolError("No supported fields were provided to update.")
        if "title" not in changes_args:
            display_changes.setdefault("task", task.title)
        arguments = {"task_id": str(task.id), **changes_args}
        current_values = {
            "project_name": project.name if project else None,
            "task_id": str(task.id),
            "title": task.title,
            "description": task.description,
            "status": task.status,
            "priority": task.priority,
            "assignee": task.assignee.full_name if task.assignee else None,
            "due_date": task.due_date.isoformat() if task.due_date else None,
            "is_critical": task.is_critical,
        }
        proposed_values = {
            "project_name": project.name if project else None,
            "title": changes_args.get("title", task.title),
            "changes": display_changes,
        }
        return proposal_service.create_proposal(
            db,
            workspace_id=ctx.workspace_id,
            project_id=task.project_id,
            run_id=run_id,
            conversation_id=conversation_id,
            actor_id=actor_id,
            tool_name="update_task",
            arguments=arguments,
            current_values=current_values,
            proposed_values=proposed_values,
            explanation=explanation,
            expected_updated_at=task.updated_at,
        )
    raise ToolError("Unsupported action")
