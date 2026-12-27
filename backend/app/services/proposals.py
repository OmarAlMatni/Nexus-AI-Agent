"""Human-in-the-loop proposal lifecycle.

pending -> approved -> executed
pending -> rejected
pending -> expired (after expires_at)
pending/approved -> stale (target changed before approval)
approved -> failed (execution error)

Approval is only accepted through the REST API with an authenticated workspace member.
An LLM message can never approve a proposal.
"""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import logging
import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import ConflictError, NotFoundError
from app.models import (
    AgentConversation,
    AgentMemory,
    AgentMessage,
    AgentProposal,
    AgentRun,
    Project,
    Task,
    User,
    WorkspaceMember,
)
from app.schemas.agent import ProposalOut
from app.schemas.task import TaskCreate, TaskUpdate
from app.services.activity import log_activity
from app.services import tasks as task_service

logger = logging.getLogger("nexus.proposals")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    return dt.astimezone(timezone.utc).isoformat() if dt else None


def idempotency_key(scope: str, tool_name: str, arguments: dict[str, Any]) -> str:
    raw = json.dumps({"scope": scope, "tool": tool_name, "args": arguments}, sort_keys=True, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def append_message(db: Session, conversation_id: uuid.UUID, role: str, content: str, *, run_id: uuid.UUID | None = None, events: list | None = None) -> AgentMessage:
    msg = AgentMessage(conversation_id=conversation_id, role=role, content=content, run_id=run_id, events=events or [])
    db.add(msg)
    conv = db.get(AgentConversation, conversation_id)
    if conv is not None:
        conv.updated_at = utcnow()
    return msg


def create_proposal(
    db: Session,
    *,
    workspace_id: uuid.UUID,
    project_id: uuid.UUID | None,
    run_id: uuid.UUID | None,
    conversation_id: uuid.UUID | None,
    actor_id: uuid.UUID | None,
    tool_name: str,
    arguments: dict[str, Any],
    current_values: dict[str, Any],
    proposed_values: dict[str, Any],
    explanation: str,
    expected_updated_at: datetime | None = None,
) -> AgentProposal:
    if tool_name == "update_task" and expected_updated_at is None:
        raise ValueError("update_task proposals require expected_updated_at (freshness snapshot)")
    key = idempotency_key(str(run_id) if run_id else f"{workspace_id}:{actor_id}", tool_name, arguments)
    existing = db.scalar(select(AgentProposal).where(AgentProposal.idempotency_key == key))
    if existing:
        return existing
    proposal = AgentProposal(
        workspace_id=workspace_id,
        project_id=project_id,
        run_id=run_id,
        conversation_id=conversation_id,
        created_by=actor_id,
        action_type=tool_name,
        tool_name=tool_name,
        arguments=arguments,
        current_values=current_values,
        proposed_values=proposed_values,
        explanation=explanation,
        status="pending",
        idempotency_key=key,
        expires_at=utcnow() + timedelta(hours=settings.proposal_ttl_hours),
        expected_updated_at=expected_updated_at,
    )
    db.add(proposal)
    db.flush()
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=None,
        action="agent.proposal_created",
        entity_type="proposal",
        entity_id=proposal.id,
        metadata={
            "title": proposed_values.get("title") or _action_label(tool_name),
            "project_id": str(project_id) if project_id else None,
            "project_name": proposed_values.get("project_name"),
            "tool_name": tool_name,
        },
    )
    return proposal


def _action_label(tool_name: str) -> str:
    return {"create_task": "Create task", "update_task": "Update task"}.get(tool_name, tool_name)


def serialize_proposal(db: Session, p: AgentProposal) -> ProposalOut:
    project_name = None
    if p.project_id:
        project_name = db.scalar(select(Project.name).where(Project.id == p.project_id))
    return ProposalOut(
        id=p.id,
        workspace_id=p.workspace_id,
        project_id=p.project_id,
        project_name=project_name,
        run_id=p.run_id,
        conversation_id=p.conversation_id,
        action_type=p.action_type,
        tool_name=p.tool_name,
        arguments=p.arguments or {},
        current_values=p.current_values or {},
        proposed_values=p.proposed_values or {},
        explanation=p.explanation,
        status=p.status,
        expires_at=p.expires_at,
        expected_updated_at=p.expected_updated_at,
        decided_by=p.decided_by,
        decided_at=p.decided_at,
        executed_at=p.executed_at,
        result=p.result,
        error=p.error,
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


class ProposalExpiredError(ConflictError):
    """Raised when a proposal is past expires_at. `newly_expired` is true only when this call marked it expired."""

    def __init__(self, message: str = "This proposal has expired. Ask the agent for a new one.", *, newly_expired: bool = False):
        super().__init__(message)
        self.newly_expired = newly_expired


class ProposalStaleError(ConflictError):
    """Raised when a proposal's target changed before approval. `newly_stale` is true only when this call marked it stale."""

    def __init__(self, message: str = "The board changed since this was proposed — please re-propose it.", *, newly_stale: bool = False):
        super().__init__(message)
        self.newly_stale = newly_stale


TERMINAL_PROPOSAL_STATUSES = ("executed", "rejected", "expired", "failed", "stale")


def _log_expired(db: Session, proposal: AgentProposal) -> None:
    log_activity(
        db,
        workspace_id=proposal.workspace_id,
        actor_id=None,
        action="agent.proposal_expired",
        entity_type="proposal",
        entity_id=proposal.id,
        metadata={"title": (proposal.proposed_values or {}).get("title"), "tool_name": proposal.tool_name},
    )


def _mark_stale(db: Session, proposal: AgentProposal, reason: str, actor: User | None = None) -> None:
    """Mark a proposal stale with its reason and log the activity entry. The caller commits."""
    proposal.status = "stale"
    proposal.error = reason
    if actor is not None:
        proposal.decided_by = actor.id
    proposal.decided_at = utcnow()
    log_activity(
        db,
        workspace_id=proposal.workspace_id,
        actor_id=actor.id if actor else None,
        action="agent.proposal_stale",
        entity_type="proposal",
        entity_id=proposal.id,
        metadata={"title": (proposal.proposed_values or {}).get("title"), "tool_name": proposal.tool_name, "reason": reason},
    )


def reconcile_proposals(db: Session, workspace_id: uuid.UUID | None = None) -> int:
    """Expire overdue pending proposals, mark stale pending proposals, and finalize terminal proposals whose run is still paused.

    A pending proposal past expires_at becomes expired. A pending proposal whose target
    changed since it was made (task freshness snapshot, project status, assignee
    membership) becomes stale here, so a list refresh shows it without an approve click.
    Rows are locked and only pending rows are updated, so repeated or concurrent sweeps
    cannot finalize the same proposal twice. Any terminal proposal (executed, rejected,
    expired, failed, stale) whose run is still awaiting_approval is finalized with its
    stored outcome. Errors are isolated per proposal. Returns the number of newly expired proposals.
    """
    now = utcnow()
    pending_stmt = select(AgentProposal).where(AgentProposal.status == "pending").with_for_update(skip_locked=True)
    if workspace_id:
        pending_stmt = pending_stmt.where(AgentProposal.workspace_id == workspace_id)
    pending = list(db.scalars(pending_stmt).all())
    expired = [p for p in pending if p.expires_at < now]

    # Stale sweep: pending proposals whose target no longer matches the board.
    stale: list[tuple[AgentProposal, str]] = []
    for proposal in pending:
        if proposal.expires_at < now:
            continue
        try:
            # Savepoint: a failed check must not poison the transaction or mark the row stale.
            with db.begin_nested():
                reason = _stale_reason(db, proposal)
        except Exception:
            logger.exception("Could not check freshness of proposal %s", proposal.id)
            continue
        if reason is not None:
            stale.append((proposal, reason))

    # Reconcile: any terminal proposal whose run is still paused (for example after a
    # crash between marking the outcome and finalizing the run).
    reconcile_stmt = (
        select(AgentProposal.id)
        .join(AgentRun, AgentRun.id == AgentProposal.run_id)
        .where(AgentProposal.status.in_(TERMINAL_PROPOSAL_STATUSES), AgentRun.status == "awaiting_approval")
        .with_for_update(of=AgentProposal, skip_locked=True)
    )
    if workspace_id:
        reconcile_stmt = reconcile_stmt.where(AgentProposal.workspace_id == workspace_id)
    terminal_ids = list(db.scalars(reconcile_stmt).all())
    ids = [p.id for p in expired]
    for proposal in expired:
        proposal.status = "expired"
        _log_expired(db, proposal)
    for proposal, reason in stale:
        _mark_stale(db, proposal, reason)
    db.commit()
    for proposal_id in ids + [p.id for p, _ in stale] + terminal_ids:
        try:
            finalize_proposal(db, proposal_id)
        except Exception:
            db.rollback()
            logger.exception("Could not finalize proposal %s", proposal_id)
    return len(ids)


def _outcome_message(db: Session, proposal: AgentProposal, remaining: int) -> str:
    from app.agents import responder

    values = proposal.proposed_values or {}
    status = proposal.status
    if status == "expired":
        return responder.expiry_message_for(values, remaining=remaining)
    if status == "stale":
        return responder.stale_message_for(values, reason=proposal.error, remaining=remaining)
    if status == "failed":
        return responder.failure_message_for(values, error=proposal.error, remaining=remaining)
    if status == "rejected":
        return responder.rejection_message_for(values, remaining=remaining)
    if status == "executed":
        result = proposal.result or {}
        record = {"status": "executed", "message": _result_message(db, proposal, result), "result": result}
        return responder.compose_execution_message({"execution_results": [record]})
    return "No changes were made."


def finalize_proposal(db: Session, proposal_id: uuid.UUID) -> str | None:
    """Finalize the paused agent run of a terminal proposal with its stored outcome.

    Locks the proposal and run rows and checks the run status first: if the run is already
    completed, nothing is written. Resumes the graph with the proposal's terminal status
    so that the stored outcome becomes the run's final_response. If there is no checkpoint
    or matching interrupt, writes the message directly and completes the run.
    """
    from app.agents import runtime

    db.expire_all()
    proposal = db.scalar(select(AgentProposal).where(AgentProposal.id == proposal_id).with_for_update())
    if proposal is None or proposal.status not in TERMINAL_PROPOSAL_STATUSES or proposal.conversation_id is None:
        db.commit()
        return None
    if proposal.run_id is not None:
        run = db.scalar(select(AgentRun).where(AgentRun.id == proposal.run_id).with_for_update())
        if run is not None and run.status == "completed":
            db.commit()
            return None
    conv = db.get(AgentConversation, proposal.conversation_id)
    if conv is None:
        db.commit()
        return None

    remaining = db.scalar(
        select(func.count(AgentProposal.id)).where(
            AgentProposal.conversation_id == proposal.conversation_id,
            AgentProposal.id != proposal.id,
            AgentProposal.status == "pending",
        )
    ) or 0
    outcome = _outcome_message(db, proposal, int(remaining))
    decision = proposal.status
    ws_id = proposal.workspace_id
    user_id = conv.user_id
    conv_id = proposal.conversation_id
    run_id = proposal.run_id
    pid = proposal.id
    # Release row locks before resuming: resume_run persists the run in its own session.
    db.commit()

    try:
        res = runtime.resume_run(
            workspace_id=ws_id,
            user_id=user_id,
            conversation_id=conv_id,
            proposal_id=pid,
            decision=decision,
            outcome_message=outcome,
        )
        if res.get("resumed"):
            return res.get("message") or outcome
    except Exception:
        logger.exception("Graph resume failed while finalizing %s proposal %s", decision, pid)

    # Fallback: no checkpoint to resume, so write the message directly and complete the run.
    append_message(
        db,
        conv_id,
        "assistant",
        outcome,
        run_id=run_id,
        events=[{"type": "execution", "proposal_id": str(pid), "status": decision, "message": outcome}],
    )
    if run_id is not None:
        run_row = db.get(AgentRun, run_id)
        if run_row is not None and run_row.status != "completed":
            run_row.status = "completed"
            run_row.final_response = outcome
            run_row.finished_at = utcnow()
    db.commit()
    return outcome


def get_proposal_for_member(db: Session, proposal_id: uuid.UUID, user_id: uuid.UUID) -> AgentProposal:
    """Return the proposal only if the authenticated user is a member of its workspace; otherwise 404."""
    proposal = db.get(AgentProposal, proposal_id)
    if proposal is None:
        raise NotFoundError("Proposal not found")
    membership = db.scalar(
        select(WorkspaceMember.id).where(
            WorkspaceMember.workspace_id == proposal.workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if membership is None:
        raise NotFoundError("Proposal not found")
    return proposal


def list_proposals(
    db: Session,
    workspace_id: uuid.UUID,
    *,
    status: str | None = None,
    conversation_id: uuid.UUID | None = None,
    project_id: uuid.UUID | None = None,
    limit: int = 50,
) -> list[ProposalOut]:
    reconcile_proposals(db, workspace_id)
    stmt = select(AgentProposal).where(AgentProposal.workspace_id == workspace_id).order_by(AgentProposal.created_at.desc()).limit(limit)
    if status:
        stmt = stmt.where(AgentProposal.status == status)
    if conversation_id:
        stmt = stmt.where(AgentProposal.conversation_id == conversation_id)
    if project_id:
        stmt = stmt.where(AgentProposal.project_id == project_id)
    return [serialize_proposal(db, p) for p in db.scalars(stmt).all()]


def _lock_proposal(db: Session, workspace_id: uuid.UUID, proposal_id: uuid.UUID) -> AgentProposal:
    proposal = db.scalar(
        select(AgentProposal).where(AgentProposal.id == proposal_id, AgentProposal.workspace_id == workspace_id).with_for_update()
    )
    if proposal is None:
        raise NotFoundError("Proposal not found")
    return proposal


def _result_message(db: Session, proposal: AgentProposal, result: dict[str, Any]) -> str:
    project = db.get(Project, proposal.project_id) if proposal.project_id else None
    project_suffix = f" in {project.name}" if project else ""
    if proposal.action_type == "create_task":
        assignee = result.get("assignee_name")
        assign_part = f" and assigned it to {assignee}" if assignee else ""
        return f"Created task “{result.get('title')}”{project_suffix}{assign_part}."
    if proposal.action_type == "update_task":
        changes = result.get("changes") or {}
        if changes:
            readable = ", ".join(f"{k.replace('_', ' ')} → {v}" for k, v in changes.items())
            return f"Updated task “{result.get('title')}”: {readable}."
        return f"Updated task “{result.get('title')}”."
    return "Action executed."


def _execute(db: Session, proposal: AgentProposal, actor: User) -> dict[str, Any]:
    args = proposal.arguments or {}
    if proposal.action_type == "create_task":
        project_id = uuid.UUID(str(args["project_id"]))
        payload = {k: v for k, v in args.items() if k != "project_id"}
        for key in ("assignee_id",):
            if payload.get(key):
                payload[key] = uuid.UUID(str(payload[key]))
        data = TaskCreate.model_validate(payload)
        task = task_service.create_task(db, proposal.workspace_id, project_id, actor, data, source="agent", commit=False)
        return {
            "task_id": str(task.id),
            "title": task.title,
            "status": task.status,
            "priority": task.priority,
            "assignee_name": task.assignee_name,
            "project_name": proposal.proposed_values.get("project_name"),
        }
    if proposal.action_type == "update_task":
        task_id = uuid.UUID(str(args["task_id"]))
        payload = {k: v for k, v in args.items() if k != "task_id"}
        if payload.get("assignee_id"):
            payload["assignee_id"] = uuid.UUID(str(payload["assignee_id"]))
        data = TaskUpdate.model_validate(payload)
        task = task_service.update_task(db, proposal.workspace_id, task_id, actor, data, source="agent", commit=False)
        return {"task_id": str(task.id), "title": task.title, "status": task.status, "changes": proposal.proposed_values.get("changes", {})}
    raise ConflictError(f"Unsupported proposal action: {proposal.action_type}")


def _remember_decision(db: Session, proposal: AgentProposal, actor: User, decision: str) -> None:
    if proposal.project_id is None:
        return
    label = proposal.proposed_values.get("title") or _action_label(proposal.tool_name)
    content = f"{actor.full_name} {decision} an AI proposal: {_action_label(proposal.tool_name)} “{label}” in project “{proposal.proposed_values.get('project_name', '')}”."
    db.add(
        AgentMemory(
            workspace_id=proposal.workspace_id,
            user_id=None,
            project_id=proposal.project_id,
            kind="decision",
            content=content,
            source="approval",
        )
    )


def _stale_reason(db: Session, proposal: AgentProposal) -> str | None:
    """Lock the target row and return a reason when the proposal precondition no longer holds.

    The lock is held by the current transaction until commit, so the check and the
    follow-up write see the same target row.
    """
    args = proposal.arguments or {}
    if proposal.action_type == "update_task":
        try:
            task_id = uuid.UUID(str(args.get("task_id")))
        except (TypeError, ValueError):
            return "The task no longer exists — please re-propose it."
        task = db.scalar(
            select(Task).where(Task.id == task_id, Task.workspace_id == proposal.workspace_id).with_for_update()
        )
        if task is None:
            return "The task no longer exists — please re-propose it."
        # Fail closed: unknown freshness is not verified freshness.
        expected = proposal.expected_updated_at
        current = task.updated_at
        if expected is None or current is None:
            return "The board changed since this was proposed — please re-propose it."
        if current.astimezone(timezone.utc) != expected.astimezone(timezone.utc):
            return "The board changed since this was proposed — please re-propose it."
        return None
    if proposal.action_type == "create_task":
        try:
            project_id = uuid.UUID(str(args.get("project_id")))
        except (TypeError, ValueError):
            return "The project no longer exists — please re-propose it."
        project = db.scalar(
            select(Project).where(Project.id == project_id, Project.workspace_id == proposal.workspace_id).with_for_update()
        )
        if project is None:
            return "The project no longer exists — please re-propose it."
        if project.status == "archived":
            return "The project is archived — please re-propose it."
        assignee_id = args.get("assignee_id")
        if assignee_id:
            try:
                user_id = uuid.UUID(str(assignee_id))
            except (TypeError, ValueError):
                return "The assignee is no longer a workspace member — please re-propose it."
            member = db.scalar(
                select(WorkspaceMember.id).where(
                    WorkspaceMember.workspace_id == proposal.workspace_id,
                    WorkspaceMember.user_id == user_id,
                )
            )
            if member is None:
                return "The assignee is no longer a workspace member — please re-propose it."
        return None
    return None


def _execute_locked(db: Session, proposal: AgentProposal, actor: User) -> str:
    try:
        result = _execute(db, proposal, actor)
    except Exception as exc:
        logger.warning("Proposal %s execution failed: %s", proposal.id, exc)
        db.rollback()
        fresh = db.get(AgentProposal, proposal.id)
        if fresh is not None:
            fresh.status = "failed"
            fresh.error = str(getattr(exc, "message", exc))[:1000]
            log_activity(
                db,
                workspace_id=fresh.workspace_id,
                actor_id=None,
                action="agent.proposal_failed",
                entity_type="proposal",
                entity_id=fresh.id,
                metadata={"title": fresh.proposed_values.get("title"), "error": fresh.error},
            )
            db.commit()
        raise ConflictError(f"Approved action failed: {getattr(exc, 'message', str(exc))}")
    # Task write, proposal status and audit entries commit together in one transaction.
    try:
        proposal.status = "executed"
        proposal.executed_at = utcnow()
        proposal.result = result
        proposal.error = None
        log_activity(
            db,
            workspace_id=proposal.workspace_id,
            actor_id=actor.id,
            action="agent.proposal_executed",
            entity_type="proposal",
            entity_id=proposal.id,
            metadata={"title": result.get("title"), "task_id": result.get("task_id"), "project_id": str(proposal.project_id) if proposal.project_id else None},
        )
        _remember_decision(db, proposal, actor, "approved and executed")
        db.commit()
    except Exception as exc:
        logger.exception("Could not save execution of proposal %s", proposal.id)
        db.rollback()
        raise ConflictError("Approved action could not be saved. Nothing was changed.") from exc
    return _result_message(db, proposal, result)


def mark_approved(db: Session, workspace_id: uuid.UUID, proposal_id: uuid.UUID, actor: User, *, commit: bool = True) -> tuple[AgentProposal, bool]:
    """Validate and set a proposal to approved. Returns (proposal, already_executed).

    With commit=False the pending -> approved change is flushed only, so the caller can
    commit it together with execution in one transaction.
    """
    proposal = _lock_proposal(db, workspace_id, proposal_id)
    if proposal.status == "executed":
        return proposal, True
    if proposal.status == "rejected":
        raise ConflictError("This proposal was rejected and cannot be approved")
    if proposal.status == "failed":
        raise ConflictError(f"This proposal already failed: {proposal.error or 'unknown error'}")
    if proposal.status == "expired":
        raise ProposalExpiredError(newly_expired=False)
    if proposal.status == "stale":
        raise ProposalStaleError(newly_stale=False)
    # TTL gates pending rows only. Approved rows resume execution; executed rows already returned above.
    if proposal.status == "pending" and proposal.expires_at < utcnow():
        proposal.status = "expired"
        _log_expired(db, proposal)
        db.commit()
        raise ProposalExpiredError(newly_expired=True)
    # Stale check (TOCTOU): lock the target row and compare before execution, in this transaction.
    if proposal.status in ("pending", "approved"):
        reason = _stale_reason(db, proposal)
        if reason is not None:
            _mark_stale(db, proposal, reason, actor)
            db.commit()
            raise ProposalStaleError(reason, newly_stale=True)
    if proposal.status == "approved":
        # prior approval whose execution did not finish: allow the resume to run it
        return proposal, False
    proposal.status = "approved"
    proposal.decided_by = actor.id
    proposal.decided_at = utcnow()
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="agent.proposal_approved",
        entity_type="proposal",
        entity_id=proposal.id,
        metadata={"title": proposal.proposed_values.get("title"), "tool_name": proposal.tool_name},
    )
    if commit:
        db.commit()
    else:
        db.flush()
    return proposal, False


def execute_approved(db: Session, workspace_id: uuid.UUID, proposal_id: uuid.UUID, actor: User) -> tuple[AgentProposal, str]:
    """Execute a proposal that is in status 'approved'. Locks the row to prevent double execution."""
    proposal = _lock_proposal(db, workspace_id, proposal_id)
    if proposal.status == "executed":
        return proposal, _result_message(db, proposal, proposal.result or {})
    if proposal.status != "approved":
        raise ConflictError(f"Proposal is {proposal.status} and cannot be executed")
    message = _execute_locked(db, proposal, actor)
    db.commit()
    db.refresh(proposal)
    return proposal, message


def approve_proposal(db: Session, workspace_id: uuid.UUID, proposal_id: uuid.UUID, actor: User) -> tuple[AgentProposal, str, bool]:
    proposal, already = mark_approved(db, workspace_id, proposal_id, actor, commit=False)
    if already:
        return proposal, _result_message(db, proposal, proposal.result or {}), True
    proposal, message = execute_approved(db, workspace_id, proposal_id, actor)
    return proposal, message, True


def reject_proposal(db: Session, workspace_id: uuid.UUID, proposal_id: uuid.UUID, actor: User) -> tuple[AgentProposal, str]:
    proposal = _lock_proposal(db, workspace_id, proposal_id)
    if proposal.status == "executed":
        raise ConflictError("This proposal was already executed and cannot be rejected")
    if proposal.status == "rejected":
        return proposal, "Proposal was already rejected."
    if proposal.status in ("expired", "failed", "stale"):
        raise ConflictError(f"This proposal is {proposal.status} and cannot be rejected")
    proposal.status = "rejected"
    proposal.decided_by = actor.id
    proposal.decided_at = utcnow()
    log_activity(
        db,
        workspace_id=workspace_id,
        actor_id=actor.id,
        action="agent.proposal_rejected",
        entity_type="proposal",
        entity_id=proposal.id,
        metadata={"title": proposal.proposed_values.get("title"), "tool_name": proposal.tool_name},
    )
    _remember_decision(db, proposal, actor, "rejected")
    db.commit()
    db.refresh(proposal)
    return proposal, "Proposal rejected. No changes were made."


def pending_proposals_for_run(db: Session, workspace_id: uuid.UUID, run_id: uuid.UUID) -> list[AgentProposal]:
    stmt = select(AgentProposal).where(
        AgentProposal.workspace_id == workspace_id,
        AgentProposal.run_id == run_id,
        AgentProposal.status.in_(("pending", "approved")),
    )
    return list(db.scalars(stmt).all())


def latest_pending_for_run(db: Session, workspace_id: uuid.UUID, run_id: uuid.UUID) -> AgentProposal | None:
    stmt = (
        select(AgentProposal)
        .where(AgentProposal.workspace_id == workspace_id, AgentProposal.run_id == run_id, AgentProposal.status == "pending")
        .order_by(AgentProposal.created_at.asc())
        .limit(1)
    )
    return db.scalar(stmt)
