"""Code-side resolution of model-chosen read-tool arguments (Phase 2A).

The model may choose filters (project, member, status, days, limit). It may never
choose scope:

- workspace_id and user_id always come from the authenticated session. Any
  model-supplied scope field is stripped and ignored.
- project and member names resolve to ids only inside the authenticated workspace.
  A name from another workspace never resolves.
- "me" / "myself" resolves to the signed-in user.
- A unique match proceeds with resolved ids.
- Zero or multiple matches, and invalid argument sets, never fall back to tool
  defaults. The result is an honest message that names what could not be
  resolved (and lists the candidates when ambiguous). The caller ends the run
  with status completed and runs no tool.
"""
from dataclasses import dataclass, field
import uuid
from typing import Any

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.schemas import INVALID_ARGUMENTS_KEY
from app.agents.tools import READ_TOOL_SPECS
from app.models import Project, User, WorkspaceMember

SCOPE_FIELDS = ("workspace_id", "user_id")
SELF_NAMES = ("me", "myself")


@dataclass
class ResolutionResult:
    ok: bool
    calls: list[dict[str, Any]]
    message: str = ""
    unresolved: list[str] = field(default_factory=list)


def _workspace_projects(db: Session, workspace_id: uuid.UUID) -> list[Project]:
    return list(
        db.scalars(
            select(Project)
            .where(Project.workspace_id == workspace_id, Project.status != "archived")
            .order_by(Project.name.asc())
        ).all()
    )


def _workspace_members(db: Session, workspace_id: uuid.UUID) -> list[User]:
    return [
        user
        for user, _ in db.execute(
            select(User, WorkspaceMember.role)
            .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
            .where(WorkspaceMember.workspace_id == workspace_id)
            .order_by(User.full_name.asc())
        ).all()
    ]


def _resolve_project(projects: list[Project], raw_name: str) -> tuple[Project | None, str | None]:
    needle = " ".join(raw_name.split()).strip().casefold()
    if not needle:
        return None, "Project name was empty."
    exact = [p for p in projects if p.name.casefold() == needle or p.key.casefold() == needle]
    if len(exact) == 1:
        return exact[0], None
    matches = exact if len(exact) > 1 else [p for p in projects if needle in p.name.casefold()]
    if len(matches) == 1:
        return matches[0], None
    if len(matches) > 1:
        return None, "More than one project matches “" + raw_name + "”: " + ", ".join(p.name for p in matches) + ". Please be more specific."
    available = ", ".join(p.name for p in projects) or "none"
    return None, "Project “" + raw_name + "” was not found in this workspace. Available projects: " + available + "."


def _resolve_member(members: list[User], raw_name: str) -> tuple[User | None, str | None]:
    needle = " ".join(raw_name.split()).strip().casefold()
    if not needle:
        return None, "Member name was empty."
    exact = [u for u in members if u.full_name.casefold() == needle or u.email.casefold() == needle]
    if len(exact) == 1:
        return exact[0], None
    if len(exact) > 1:
        return None, "More than one workspace member matches “" + raw_name + "”: " + ", ".join(u.full_name for u in exact) + ". Please use the full name."
    partial = [
        u
        for u in members
        if u.full_name.casefold().startswith(needle)
        or needle in u.full_name.casefold()
        or u.full_name.split()[0].casefold() == needle
        or u.email.casefold().split("@")[0] == needle
    ]
    if len(partial) == 1:
        return partial[0], None
    if len(partial) > 1:
        return None, "More than one workspace member matches “" + raw_name + "”: " + ", ".join(u.full_name for u in partial) + ". Please use the full name."
    available = ", ".join(u.full_name for u in members) or "none"
    return None, "No workspace member matches “" + raw_name + "”. Workspace members: " + available + "."


def _format_validation_error(exc: ValidationError) -> str:
    parts = []
    for err in exc.errors():
        location = ".".join(str(p) for p in err.get("loc") or ()) or "arguments"
        parts.append(f"{location}: {err.get('msg')}")
    return "; ".join(parts)


def resolve_tool_arguments(
    db: Session,
    *,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    calls: list[dict[str, Any]],
) -> ResolutionResult:
    """Resolve planned read-tool calls to validated, workspace-scoped arguments."""
    projects = _workspace_projects(db, workspace_id)
    members = _workspace_members(db, workspace_id)
    project_ids = {p.id for p in projects}
    member_ids = {u.id for u in members}
    resolved: list[dict[str, Any]] = []
    errors: list[str] = []
    unresolved: list[str] = []

    for entry in calls:
        if not isinstance(entry, dict):
            errors.append("A planned tool entry is not an object.")
            continue
        name = entry.get("name")
        spec = READ_TOOL_SPECS.get(name) if isinstance(name, str) else None
        if spec is None:
            errors.append(f"Unknown read tool “{name}”.")
            unresolved.append(str(name))
            continue
        raw = entry.get("arguments")
        if raw is None:
            raw = {}
        if not isinstance(raw, dict) or INVALID_ARGUMENTS_KEY in raw:
            errors.append(f"Invalid arguments for {name}: arguments must be a JSON object.")
            unresolved.append(name)
            continue
        args = dict(raw)
        # Scope always comes from the session. Model-supplied scope fields are ignored.
        for key in SCOPE_FIELDS:
            args.pop(key, None)

        tool_errors: list[str] = []

        if "project_name" in args:
            project_name = args.pop("project_name")
            if project_name is not None:
                if not isinstance(project_name, str):
                    tool_errors.append(f"Invalid argument project_name for {name}: must be a string.")
                else:
                    project, error = _resolve_project(projects, project_name)
                    if error:
                        tool_errors.append(error)
                        unresolved.append(f"project “{project_name}”")
                    else:
                        assert project is not None
                        existing = args.get("project_id")
                        if existing is not None and str(existing) != str(project.id):
                            tool_errors.append(f"Arguments for {name} name two different projects.")
                        else:
                            args["project_id"] = str(project.id)

        if "project_id" in args and args["project_id"] is not None:
            try:
                pid = uuid.UUID(str(args["project_id"]))
            except (ValueError, AttributeError, TypeError):
                tool_errors.append(f"Invalid argument project_id for {name}: must be a UUID or use project_name.")
            else:
                if pid not in project_ids:
                    tool_errors.append("Project not found in this workspace.")
                    unresolved.append("project")
                else:
                    args["project_id"] = str(pid)

        if "assignee_name" in args and "assignee_name" in spec.args_model.model_fields:
            assignee_name = args.pop("assignee_name")
            if assignee_name is not None:
                if not isinstance(assignee_name, str):
                    tool_errors.append(f"Invalid argument assignee_name for {name}: must be a string.")
                elif assignee_name.strip().casefold() in SELF_NAMES:
                    args["assignee_id"] = str(user_id)
                else:
                    member, error = _resolve_member(members, assignee_name)
                    if error:
                        tool_errors.append(error)
                        unresolved.append(f"member “{assignee_name}”")
                    else:
                        assert member is not None
                        args["assignee_id"] = str(member.id)

        if "assignee_id" in args and args["assignee_id"] is not None:
            try:
                aid = uuid.UUID(str(args["assignee_id"]))
            except (ValueError, AttributeError, TypeError):
                tool_errors.append(f"Invalid argument assignee_id for {name}: must be a UUID or use assignee_name.")
            else:
                if aid not in member_ids:
                    tool_errors.append("Member not found in this workspace.")
                    unresolved.append("member")
                else:
                    args["assignee_id"] = str(aid)

        if tool_errors:
            errors.extend(tool_errors)
            continue

        try:
            validated = spec.args_model.model_validate(args)
        except ValidationError as exc:
            errors.append(f"Invalid arguments for {name}: {_format_validation_error(exc)}.")
            unresolved.append(name)
            continue
        resolved.append({"name": name, "arguments": validated.model_dump(mode="json", exclude_none=True)})

    if errors:
        return ResolutionResult(ok=False, calls=[], message=" ".join(errors), unresolved=unresolved)
    return ResolutionResult(ok=True, calls=resolved)
