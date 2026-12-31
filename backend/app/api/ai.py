import asyncio
import json
import logging
import threading
import uuid

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.agents import llm, runtime
from app.api.deps import get_current_user, get_membership
from app.core.config import settings
from app.core.errors import ConflictError, NotFoundError
from app.core.rate_limit import rate_limiter
from app.database.session import get_db
from app.models import (
    AgentConversation,
    AgentMessage,
    AgentProposal,
    AgentRun,
    Project,
    User,
    WorkspaceMember,
)
from app.schemas.agent import (
    AgentConfigOut,
    AgentMessageOut,
    AgentRunOut,
    ChatRequest,
    ConversationDetailOut,
    ConversationOut,
    ProposalDecisionOut,
    ProposalOut,
    SetContextRequest,
)
from app.services import proposals as proposal_service

logger = logging.getLogger("nexus.ai")
router = APIRouter(prefix="/ai", tags=["ai"])


def _sse(event: dict) -> str:
    return f"data: {json.dumps(event, default=str)}\n\n"


def _run_out(run: AgentRun) -> AgentRunOut:
    return AgentRunOut(
        id=run.id,
        conversation_id=run.conversation_id,
        project_id=run.project_id,
        status=run.status,
        intent=run.intent,
        mode=run.mode,
        grounding=run.grounding,
        grounding_violations=run.grounding_violations or [],
        prompt_version=run.prompt_version,
        model=run.model,
        plan=run.plan or {},
        tool_calls=run.tool_calls or [],
        tool_results=run.tool_results or [],
        risk_findings=run.risk_findings or [],
        events=run.events or [],
        token_usage=run.token_usage or {},
        final_response=run.final_response,
        error=run.error,
        started_at=run.started_at,
        finished_at=run.finished_at,
    )


def _conversation_out(db: Session, conv: AgentConversation) -> ConversationOut:
    last = db.scalar(
        select(AgentMessage.content).where(AgentMessage.conversation_id == conv.id).order_by(AgentMessage.created_at.desc()).limit(1)
    )
    pending = db.scalar(
        select(func.count(AgentProposal.id)).where(
            AgentProposal.conversation_id == conv.id, AgentProposal.status == "pending"
        )
    )
    project_name = db.scalar(select(Project.name).where(Project.id == conv.project_id)) if conv.project_id else None
    return ConversationOut(
        id=conv.id,
        title=conv.title,
        project_id=conv.project_id,
        project_name=project_name,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
        last_message=(last or "")[:160] or None,
        pending_proposals=int(pending or 0),
    )


# ---------------------------------------------------------------- chat (SSE)
@router.post("/chat")
async def chat(
    data: ChatRequest,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rate_limiter.check(f"ai-chat:{user.id}", settings.ai_rate_limit_per_minute)
    conv, run, history = runtime.start_chat_turn(db, member.workspace_id, user.id, data)
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()

    def emit(event: dict) -> None:
        loop.call_soon_threadsafe(queue.put_nowait, event)

    message = data.message.strip()

    def worker() -> None:
        try:
            runtime.run_turn(
                run_id=run.id,
                conversation_id=conv.id,
                workspace_id=member.workspace_id,
                user_id=user.id,
                project_id=conv.project_id,
                message=message,
                history=history,
                emit=emit,
            )
        except Exception:
            logger.exception("Agent worker crashed for run %s", run.id)
            emit({"type": "error", "message": "Unexpected agent failure. No changes were made."})
            emit({"type": "done", "run_id": str(run.id), "status": "failed"})
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=worker, daemon=True, name=f"agent-{run.id}").start()

    async def event_stream():
        yield _sse(
            {
                "type": "meta",
                "conversation_id": str(conv.id),
                "run_id": str(run.id),
                "mode": run.mode,
                "model": run.model,
                "title": conv.title,
                "project_id": str(conv.project_id) if conv.project_id else None,
            }
        )
        while True:
            item = await queue.get()
            if item is None:
                break
            yield _sse(item)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


# ---------------------------------------------------------------- conversations
@router.get("/conversations", response_model=list[ConversationOut])
def list_conversations(member: WorkspaceMember = Depends(get_membership), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(AgentConversation)
        .where(AgentConversation.workspace_id == member.workspace_id, AgentConversation.user_id == user.id)
        .order_by(AgentConversation.updated_at.desc())
        .limit(50)
    ).all()
    return [_conversation_out(db, c) for c in rows]


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailOut)
def get_conversation(conversation_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.scalar(
        select(AgentConversation).where(
            AgentConversation.id == conversation_id,
            AgentConversation.workspace_id == member.workspace_id,
            AgentConversation.user_id == user.id,
        )
    )
    if conv is None:
        raise NotFoundError("Conversation not found")
    messages = list(db.scalars(select(AgentMessage).where(AgentMessage.conversation_id == conv.id).order_by(AgentMessage.created_at.asc())).all())
    runs = list(db.scalars(select(AgentRun).where(AgentRun.conversation_id == conv.id).order_by(AgentRun.created_at.desc()).limit(20)).all())
    proposals = proposal_service.list_proposals(db, member.workspace_id, conversation_id=conv.id)
    return ConversationDetailOut(
        conversation=_conversation_out(db, conv),
        messages=[
            AgentMessageOut(id=m.id, role=m.role, content=m.content, events=m.events or [], run_id=m.run_id, created_at=m.created_at)
            for m in messages
        ],
        runs=[_run_out(r) for r in runs],
        proposals=proposals,
    )


@router.patch("/conversations/{conversation_id}/context", response_model=ConversationOut)
def set_context(
    conversation_id: uuid.UUID,
    data: SetContextRequest,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conv = db.scalar(
        select(AgentConversation).where(
            AgentConversation.id == conversation_id,
            AgentConversation.workspace_id == member.workspace_id,
            AgentConversation.user_id == user.id,
        )
    )
    if conv is None:
        raise NotFoundError("Conversation not found")
    if data.project_id is not None:
        project = db.scalar(select(Project).where(Project.id == data.project_id, Project.workspace_id == member.workspace_id))
        if project is None:
            raise NotFoundError("Project not found")
    conv.project_id = data.project_id
    db.commit()
    db.refresh(conv)
    return _conversation_out(db, conv)


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.scalar(
        select(AgentConversation).where(
            AgentConversation.id == conversation_id,
            AgentConversation.workspace_id == member.workspace_id,
            AgentConversation.user_id == user.id,
        )
    )
    if conv is None:
        raise NotFoundError("Conversation not found")
    db.delete(conv)
    db.commit()
    return {"message": "Conversation deleted"}


@router.get("/runs/{run_id}", response_model=AgentRunOut)
def get_run(run_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    run = db.scalar(select(AgentRun).where(AgentRun.id == run_id, AgentRun.workspace_id == member.workspace_id))
    if run is None:
        raise NotFoundError("Run not found")
    return _run_out(run)


# ---------------------------------------------------------------- proposals
@router.get("/proposals", response_model=list[ProposalOut])
def list_proposals(
    status: str | None = Query(default=None),
    conversation_id: uuid.UUID | None = Query(default=None),
    project_id: uuid.UUID | None = Query(default=None),
    member: WorkspaceMember = Depends(get_membership),
    db: Session = Depends(get_db),
):
    return proposal_service.list_proposals(
        db, member.workspace_id, status=status, conversation_id=conversation_id, project_id=project_id
    )


@router.get("/proposals/{proposal_id}", response_model=ProposalOut)
def get_proposal(proposal_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    p = db.scalar(select(AgentProposal).where(AgentProposal.id == proposal_id, AgentProposal.workspace_id == member.workspace_id))
    if p is None:
        raise NotFoundError("Proposal not found")
    return proposal_service.serialize_proposal(db, p)


@router.post("/proposals/{proposal_id}/approve", response_model=ProposalDecisionOut)
def approve_proposal(proposal_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rate_limiter.check(f"ai-proposal:{user.id}", settings.ai_rate_limit_per_minute)
    # Authorization is checked against the proposal's workspace from the database (never request body/header).
    proposal = proposal_service.get_proposal_for_member(db, proposal_id, user.id)
    ws = proposal.workspace_id
    try:
        proposal, already = proposal_service.mark_approved(db, ws, proposal_id, user, commit=False)
    except proposal_service.ProposalExpiredError as exc:
        if exc.newly_expired:
            try:
                proposal_service.finalize_proposal(db, proposal_id)
            except Exception:
                logger.exception("Could not finalize expired proposal %s", proposal_id)
        raise
    except proposal_service.ProposalStaleError as exc:
        if exc.newly_stale:
            try:
                proposal_service.finalize_proposal(db, proposal_id)
            except Exception:
                logger.exception("Could not finalize stale proposal %s", proposal_id)
        raise
    if already:
        msg = proposal_service._result_message(db, proposal, proposal.result or {})
        return ProposalDecisionOut(proposal=proposal_service.serialize_proposal(db, proposal), message=msg, executed=True)

    try:
        # Approval + task write + status -> executed + audit commit in one transaction.
        proposal, direct_message = proposal_service.execute_approved(db, ws, proposal_id, user)
    except ConflictError:
        db.expire_all()
        fresh = db.get(AgentProposal, proposal_id)
        if fresh is not None and fresh.status == "failed":
            # Domain failure: finalize the paused run with a failure message.
            try:
                message = proposal_service.finalize_proposal(db, proposal_id) or fresh.error or "The approved action could not be completed."
            except Exception:
                logger.exception("Could not finalize failed proposal %s", proposal_id)
                message = fresh.error or "The approved action could not be completed."
            db.expire_all()
            fresh = db.get(AgentProposal, proposal_id) or fresh
            return ProposalDecisionOut(proposal=proposal_service.serialize_proposal(db, fresh), message=message, executed=False)
        raise

    resumed = False
    resumed_message: str | None = None
    if proposal.conversation_id is not None:
        try:
            res = runtime.resume_run(
                workspace_id=ws, user_id=user.id, conversation_id=proposal.conversation_id, proposal_id=proposal.id, decision="approved"
            )
            if res.get("resumed"):
                resumed = True
                resumed_message = res.get("message")
        except Exception:
            logger.exception("Graph resume failed after approval of %s", proposal.id)

    if not resumed and proposal.conversation_id is not None:
        # No graph checkpoint to resume: write the confirmation directly.
        proposal_service.append_message(
            db,
            proposal.conversation_id,
            "assistant",
            direct_message,
            run_id=proposal.run_id,
            events=[{"type": "execution", "proposal_id": str(proposal.id), "status": "executed", "message": direct_message}],
        )
        db.commit()
    db.expire_all()
    fresh = db.get(AgentProposal, proposal.id)
    if fresh is None:
        raise NotFoundError("Proposal not found")
    if fresh.status == "executed":
        message = proposal_service._result_message(db, fresh, fresh.result or {})
    else:
        message = (resumed_message or fresh.error or "The approved action could not be completed.")
    return ProposalDecisionOut(proposal=proposal_service.serialize_proposal(db, fresh), message=message, executed=fresh.status == "executed")


@router.post("/proposals/{proposal_id}/reject", response_model=ProposalDecisionOut)
def reject_proposal(proposal_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rate_limiter.check(f"ai-proposal:{user.id}", settings.ai_rate_limit_per_minute)
    # Authorization is checked against the proposal's workspace from the database (never request body/header).
    target = proposal_service.get_proposal_for_member(db, proposal_id, user.id)
    ws = target.workspace_id
    proposal, msg = proposal_service.reject_proposal(db, ws, proposal_id, user)
    resumed = False
    if proposal.conversation_id is not None and proposal.run_id is not None:
        try:
            res = runtime.resume_run(
                workspace_id=ws, user_id=user.id, conversation_id=proposal.conversation_id, proposal_id=proposal.id, decision="rejected"
            )
            if res.get("resumed"):
                resumed = True
                msg = res.get("message") or msg
        except Exception:
            logger.exception("Graph resume failed after rejection of %s", proposal.id)
    if not resumed and proposal.conversation_id is not None:
        proposal_service.append_message(
            db,
            proposal.conversation_id,
            "assistant",
            msg,
            run_id=proposal.run_id,
            events=[{"type": "execution", "proposal_id": str(proposal.id), "status": "rejected", "message": msg}],
        )
        db.commit()
    db.expire_all()
    fresh = db.get(AgentProposal, proposal.id)
    return ProposalDecisionOut(proposal=proposal_service.serialize_proposal(db, fresh), message=msg, executed=False)


# ---------------------------------------------------------------- config
@router.get("/config", response_model=AgentConfigOut)
def agent_config(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    # Same default project as the agent: active project with the nearest deadline
    project = db.scalar(
        select(Project)
        .where(Project.workspace_id == member.workspace_id, Project.status.in_(("active", "on_hold", "planning")))
        .order_by(Project.due_date.asc().nulls_last(), Project.created_at.desc())
        .limit(1)
    )
    teammate = db.scalar(
        select(User)
        .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
        .where(WorkspaceMember.workspace_id == member.workspace_id, User.id != member.user_id)
        .order_by(User.full_name.asc())
        .limit(1)
    )
    assign_question = (
        f"Create a task to prepare the launch checklist and assign it to {teammate.full_name}" if teammate else "Create a task to prepare the launch checklist"
    )
    questions = [
        "Why is my project behind schedule?",
        "Which tasks are overdue?",
        "What is blocked right now?",
        "Who has too much work?",
        "What should the team focus on this week?",
        assign_question,
        "Generate a project report",
    ]
    if project is not None:
        questions = [
            f"What is the status of {project.name}?",
            f"Why is {project.name} behind schedule?",
            "Which tasks are overdue?",
            "What is blocked right now?",
            "Who has too much work?",
            assign_question,
            "Generate a project report",
        ]
    enabled = llm.llm_enabled()
    return AgentConfigOut(
        llm_enabled=enabled,
        mode="llm" if enabled else "offline",
        model=settings.gemini_model if enabled else None,
        suggested_questions=questions,
    )
