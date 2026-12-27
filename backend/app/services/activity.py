from typing import Any
import uuid

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.models import AuditLog, User
from app.schemas.dashboard import ActivityItem


def log_activity(
    db: Session,
    *,
    workspace_id: uuid.UUID,
    actor_id: uuid.UUID | None,
    action: str,
    entity_type: str,
    entity_id: uuid.UUID | None = None,
    metadata: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        workspace_id=workspace_id,
        actor_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        metadata_=metadata or {},
    )
    db.add(entry)
    return entry


def summarize(action: str, actor: str, metadata: dict[str, Any]) -> str:
    title = metadata.get("title") or metadata.get("name") or metadata.get("summary") or ""
    if action == "project.created":
        return f"{actor} created project “{title}”"
    if action == "project.updated":
        return f"{actor} updated project “{title}”"
    if action == "project.archived":
        return f"{actor} archived project “{title}”"
    if action == "project.member_added":
        return f"{actor} added {metadata.get('member_name', 'a member')} to “{title}”"
    if action == "project.member_removed":
        return f"{actor} removed {metadata.get('member_name', 'a member')} from “{title}”"
    if action == "task.created":
        return f"{actor} created task “{title}”"
    if action == "task.updated":
        changes = metadata.get("changes") or {}
        if set(changes.keys()) == {"status"}:
            return f"{actor} moved “{title}” to {str(changes['status']).replace('_', ' ')}"
        return f"{actor} updated task “{title}”"
    if action == "task.deleted":
        return f"{actor} deleted task “{title}”"
    if action == "task.comment_added":
        return f"{actor} commented on “{title}”"
    if action == "task.dependency_added":
        return f"{actor} linked a dependency on “{title}”"
    if action == "task.dependency_removed":
        return f"{actor} removed a dependency from “{title}”"
    if action == "agent.proposal_created":
        return f"{actor} — AI proposed: {title}"
    if action == "agent.proposal_approved":
        return f"{actor} approved AI proposal: {title}"
    if action == "agent.proposal_rejected":
        return f"{actor} rejected AI proposal: {title}"
    if action == "agent.proposal_executed":
        return f"AI executed approved action: {title}"
    if action == "agent.proposal_failed":
        return f"Approved action failed: {title}"
    if action == "agent.proposal_expired":
        return f"AI proposal expired: {title}"
    if action == "agent.proposal_stale":
        return f"AI proposal went stale: {title}"
    if action == "workspace.invite_sent":
        return f"{actor} invited {metadata.get('name', 'a person')} to the workspace and is waiting for approval"
    if action == "workspace.invite_accepted":
        return f"{actor} accepted the workspace invitation"
    if action == "workspace.invite_declined":
        return f"{actor} declined the workspace invitation"
    if action == "workspace.member_added":
        return f"{actor} added {metadata.get('name', 'a member')} to the workspace"
    if action == "workspace.member_role_changed":
        return f"{actor} changed {metadata.get('name', 'a member')}'s role to {metadata.get('role', 'member')}"
    if action == "workspace.updated":
        return f"{actor} updated workspace settings"
    if action == "workspace.created":
        return f"{actor} created workspace “{title}”"
    return f"{actor} {action.replace('.', ' ')}"


def serialize_activity(entry: AuditLog, actor: User | None) -> ActivityItem:
    actor_name = actor.full_name if actor else "Nexus AI"
    return ActivityItem(
        id=entry.id,
        action=entry.action,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
        actor_name=actor_name,
        actor_color=actor.avatar_color if actor else "#7465F5",
        summary=summarize(entry.action, actor_name, entry.metadata_ or {}),
        created_at=entry.created_at,
        metadata=entry.metadata_ or {},
    )


def list_activity(
    db: Session,
    workspace_id: uuid.UUID,
    *,
    limit: int = 30,
    entity_type: str | None = None,
    entity_id: uuid.UUID | None = None,
) -> list[ActivityItem]:
    stmt = (
        select(AuditLog, User)
        .outerjoin(User, User.id == AuditLog.actor_id)
        .where(AuditLog.workspace_id == workspace_id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    if entity_type and entity_id and entity_type == "project":
        # project timeline: project-level events plus task/comment events that carry the project id in metadata
        stmt = stmt.where(
            or_(
                and_(AuditLog.entity_type == "project", AuditLog.entity_id == entity_id),
                AuditLog.metadata_["project_id"].astext == str(entity_id),
            )
        )
    else:
        if entity_type:
            stmt = stmt.where(AuditLog.entity_type == entity_type)
        if entity_id:
            stmt = stmt.where(AuditLog.entity_id == entity_id)
    rows = db.execute(stmt).all()
    return [serialize_activity(entry, actor) for entry, actor in rows]
