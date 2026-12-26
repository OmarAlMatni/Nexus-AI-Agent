from datetime import datetime, timezone
import uuid

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_membership
from app.core.errors import ConflictError, ForbiddenError, NotFoundError
from app.database.session import get_db
from app.models import Task, User, Workspace, WorkspaceInvitation, WorkspaceMember
from app.schemas.common import MessageOut, WorkspaceInvitationOut, WorkspaceMemberOut, WorkspaceOut
from app.schemas.workspace import WorkspaceCreate, WorkspaceMemberAdd, WorkspaceMemberRoleUpdate, WorkspaceUpdate
from app.services import projects as project_service
from app.services.activity import log_activity

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


@router.get("", response_model=list[WorkspaceOut])
def list_workspaces(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Workspace)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id)
        .order_by(WorkspaceMember.created_at.asc())
    ).all()
    return [WorkspaceOut.model_validate(w) for w in rows]


@router.post("", response_model=WorkspaceOut, status_code=201)
def create_workspace_route(data: WorkspaceCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ws = project_service.create_workspace(db, user, data.name, data.description)
    db.commit()
    db.refresh(ws)
    return WorkspaceOut.model_validate(ws)


@router.patch("", response_model=WorkspaceOut)
def update_workspace(
    data: WorkspaceUpdate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ws = db.get(Workspace, member.workspace_id)
    if ws is None:
        raise NotFoundError("Workspace not found")
    changes = data.model_dump(exclude_unset=True)
    if member.role not in ("owner", "admin"):
        from app.core.errors import ForbiddenError

        raise ForbiddenError("Only workspace owners and admins can change workspace settings")
    for key, value in changes.items():
        setattr(ws, key, value.strip() if isinstance(value, str) else value)
    log_activity(db, workspace_id=ws.id, actor_id=user.id, action="workspace.updated", entity_type="workspace", entity_id=ws.id, metadata={"name": ws.name})
    db.commit()
    db.refresh(ws)
    return WorkspaceOut.model_validate(ws)


@router.get("/members", response_model=list[WorkspaceMemberOut])
def list_members(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    open_counts = dict(
        db.execute(
            select(Task.assignee_id, func.count(Task.id))
            .where(Task.workspace_id == member.workspace_id, Task.status != "done", Task.assignee_id.is_not(None))
            .group_by(Task.assignee_id)
        ).all()
    )
    rows = db.execute(
        select(User, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
        .where(WorkspaceMember.workspace_id == member.workspace_id)
        .order_by(User.full_name.asc())
    ).all()
    return [
        WorkspaceMemberOut(user_id=u.id, email=u.email, full_name=u.full_name, avatar_color=u.avatar_color, role=role, open_tasks=open_counts.get(u.id, 0))
        for u, role in rows
    ]


def _invitation_out(
    db: Session,
    inv: WorkspaceInvitation,
    workspace_name: str | None = None,
    inviter_name: str | None = None,
) -> WorkspaceInvitationOut:
    if workspace_name is None:
        ws = db.get(Workspace, inv.workspace_id)
        workspace_name = ws.name if ws else ""
    if inviter_name is None and inv.invited_by is not None:
        inviter = db.get(User, inv.invited_by)
        inviter_name = inviter.full_name if inviter else None
    return WorkspaceInvitationOut(
        id=inv.id,
        workspace_id=inv.workspace_id,
        workspace_name=workspace_name,
        email=inv.email,
        role=inv.role,
        status=inv.status,
        invited_by_name=inviter_name,
        created_at=inv.created_at,
        responded_at=inv.responded_at,
    )


def _get_user_invitation(db: Session, invitation_id: str, user: User) -> WorkspaceInvitation:
    try:
        iid = uuid.UUID(invitation_id)
    except ValueError:
        raise NotFoundError("Invitation not found")
    inv = db.get(WorkspaceInvitation, iid)
    if inv is None:
        raise NotFoundError("Invitation not found")
    if inv.email.lower() != user.email.lower():
        raise ForbiddenError("This invitation is for another email address")
    return inv


@router.post("/members", response_model=WorkspaceInvitationOut, status_code=201)
def add_member(
    data: WorkspaceMemberAdd,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if member.role not in ("owner", "admin"):
        raise ForbiddenError("Only workspace owners and admins can add members")
    email = data.email.lower().strip()
    target = db.scalar(select(User).where(User.email == email))
    if target is None:
        raise NotFoundError("No account found for this email. Ask the person to create an account first.")
    existing = db.scalar(
        select(WorkspaceMember).where(WorkspaceMember.workspace_id == member.workspace_id, WorkspaceMember.user_id == target.id)
    )
    if existing is not None:
        raise ConflictError("This person is already a member of the workspace")
    pending = db.scalar(
        select(WorkspaceInvitation).where(
            WorkspaceInvitation.workspace_id == member.workspace_id,
            WorkspaceInvitation.email == email,
            WorkspaceInvitation.status == "pending",
        )
    )
    if pending is not None:
        raise ConflictError("An invitation for this email is already waiting for approval")
    inv = WorkspaceInvitation(
        workspace_id=member.workspace_id,
        email=email,
        role="member",
        status="pending",
        invited_by=user.id,
    )
    db.add(inv)
    log_activity(
        db,
        workspace_id=member.workspace_id,
        actor_id=user.id,
        action="workspace.invite_sent",
        entity_type="user",
        entity_id=target.id,
        metadata={"name": target.full_name, "email": target.email},
    )
    db.commit()
    db.refresh(inv)
    return _invitation_out(db, inv, inviter_name=user.full_name)


@router.get("/invitations", response_model=list[WorkspaceInvitationOut])
def list_workspace_invitations(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    rows = db.execute(
        select(WorkspaceInvitation, Workspace.name, User.full_name)
        .join(Workspace, Workspace.id == WorkspaceInvitation.workspace_id)
        .outerjoin(User, User.id == WorkspaceInvitation.invited_by)
        .where(WorkspaceInvitation.workspace_id == member.workspace_id, WorkspaceInvitation.status == "pending")
        .order_by(WorkspaceInvitation.created_at.desc())
    ).all()
    return [_invitation_out(db, inv, workspace_name=ws_name, inviter_name=inviter_name) for inv, ws_name, inviter_name in rows]


@router.get("/invitations/me", response_model=list[WorkspaceInvitationOut])
def list_my_invitations(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(WorkspaceInvitation, Workspace.name, User.full_name)
        .join(Workspace, Workspace.id == WorkspaceInvitation.workspace_id)
        .outerjoin(User, User.id == WorkspaceInvitation.invited_by)
        .where(WorkspaceInvitation.email == user.email.lower(), WorkspaceInvitation.status == "pending")
        .order_by(WorkspaceInvitation.created_at.desc())
    ).all()
    return [_invitation_out(db, inv, workspace_name=ws_name, inviter_name=inviter_name) for inv, ws_name, inviter_name in rows]


@router.post("/invitations/{invitation_id}/accept", response_model=WorkspaceInvitationOut)
def accept_invitation(invitation_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    inv = _get_user_invitation(db, invitation_id, user)
    if inv.status != "pending":
        raise ConflictError("This invitation is no longer pending")
    existing = db.scalar(
        select(WorkspaceMember).where(WorkspaceMember.workspace_id == inv.workspace_id, WorkspaceMember.user_id == user.id)
    )
    if existing is None:
        db.add(WorkspaceMember(workspace_id=inv.workspace_id, user_id=user.id, role=inv.role or "member"))
    inv.status = "accepted"
    inv.responded_at = datetime.now(timezone.utc)
    log_activity(
        db,
        workspace_id=inv.workspace_id,
        actor_id=user.id,
        action="workspace.invite_accepted",
        entity_type="user",
        entity_id=user.id,
        metadata={"name": user.full_name, "email": user.email},
    )
    db.commit()
    db.refresh(inv)
    return _invitation_out(db, inv)


@router.post("/invitations/{invitation_id}/decline", response_model=WorkspaceInvitationOut)
def decline_invitation(invitation_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    inv = _get_user_invitation(db, invitation_id, user)
    if inv.status != "pending":
        raise ConflictError("This invitation is no longer pending")
    inv.status = "declined"
    inv.responded_at = datetime.now(timezone.utc)
    log_activity(
        db,
        workspace_id=inv.workspace_id,
        actor_id=user.id,
        action="workspace.invite_declined",
        entity_type="user",
        entity_id=user.id,
        metadata={"name": user.full_name, "email": user.email},
    )
    db.commit()
    db.refresh(inv)
    return _invitation_out(db, inv)


@router.patch("/members/{user_id}/role", response_model=WorkspaceMemberOut)
def change_member_role(
    user_id: str,
    data: WorkspaceMemberRoleUpdate,
    member: WorkspaceMember = Depends(get_membership),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if member.role != "owner":
        raise ForbiddenError("Only the workspace owner can change member roles")
    try:
        uid = uuid.UUID(user_id)
    except ValueError:
        raise NotFoundError("Member not found")
    target = db.scalar(
        select(WorkspaceMember).where(WorkspaceMember.workspace_id == member.workspace_id, WorkspaceMember.user_id == uid)
    )
    if target is None:
        raise NotFoundError("Member not found")
    if target.role == "owner":
        raise ConflictError("The workspace owner's role cannot be changed")
    target_user = db.get(User, uid)
    if target_user is None:
        raise NotFoundError("Member not found")
    if target.role != data.role:
        target.role = data.role
        log_activity(
            db,
            workspace_id=member.workspace_id,
            actor_id=user.id,
            action="workspace.member_role_changed",
            entity_type="user",
            entity_id=target.user_id,
            metadata={"name": target_user.full_name, "email": target_user.email, "role": data.role},
        )
        db.commit()
    open_tasks = db.scalar(
        select(func.count(Task.id)).where(
            Task.workspace_id == member.workspace_id, Task.status != "done", Task.assignee_id == uid
        )
    ) or 0
    return WorkspaceMemberOut(
        user_id=target_user.id,
        email=target_user.email,
        full_name=target_user.full_name,
        avatar_color=target_user.avatar_color,
        role=target.role,
        open_tasks=open_tasks,
    )


@router.delete("/members/{user_id}", response_model=MessageOut)
def remove_member(user_id: str, member: WorkspaceMember = Depends(get_membership), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from app.core.errors import ConflictError, ForbiddenError

    if member.role not in ("owner", "admin"):
        raise ForbiddenError("Only workspace owners and admins can remove members")
    import uuid

    try:
        uid = uuid.UUID(user_id)
    except ValueError:
        raise NotFoundError("Member not found")
    target = db.scalar(select(WorkspaceMember).where(WorkspaceMember.workspace_id == member.workspace_id, WorkspaceMember.user_id == uid))
    if target is None:
        raise NotFoundError("Member not found")
    if target.role == "owner":
        raise ConflictError("The workspace owner cannot be removed")
    db.delete(target)
    db.commit()
    return MessageOut(message="Member removed from workspace")
