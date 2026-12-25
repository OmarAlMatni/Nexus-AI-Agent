import uuid

from fastapi import APIRouter, Depends, Header
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.errors import ConflictError, UnauthorizedError
from app.core.security import create_access_token, hash_password, verify_password
from app.database.session import get_db
from app.models import User, Workspace, WorkspaceMember
from app.schemas.auth import AuthResponse, LoginRequest, MeResponse, SignupRequest
from app.schemas.common import UserOut, WorkspaceOut
from app.services.projects import create_workspace

router = APIRouter(prefix="/auth", tags=["auth"])
PALETTE = ["#7465F5", "#20C997", "#F5B544", "#F06565", "#3B82F6", "#EC4899", "#8B5CF6", "#14B8A6"]


def _workspaces_for(db: Session, user_id: uuid.UUID) -> list[Workspace]:
    return list(
        db.scalars(
            select(Workspace)
            .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
            .where(WorkspaceMember.user_id == user_id)
            .order_by(WorkspaceMember.created_at.asc())
        ).all()
    )


@router.post("/signup", response_model=AuthResponse, status_code=201)
def signup(data: SignupRequest, db: Session = Depends(get_db)):
    email = data.email.lower().strip()
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise ConflictError("An account with this email already exists")
    color = PALETTE[sum(ord(c) for c in email) % len(PALETTE)]
    user = User(
        email=email,
        password_hash=hash_password(data.password),
        full_name=data.full_name.strip(),
        avatar_color=color,
    )
    db.add(user)
    db.flush()
    ws = create_workspace(db, user, data.workspace_name.strip(), None)
    db.commit()
    db.refresh(user)
    db.refresh(ws)
    return AuthResponse(
        access_token=create_access_token(user.id),
        user=UserOut.model_validate(user),
        workspaces=[WorkspaceOut.model_validate(ws)],
    )


@router.post("/login", response_model=AuthResponse)
def login(data: LoginRequest, db: Session = Depends(get_db)):
    email = data.email.lower().strip()
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not user.password_hash or not verify_password(data.password, user.password_hash):
        raise UnauthorizedError("Invalid email or password")
    workspaces = _workspaces_for(db, user.id)
    return AuthResponse(
        access_token=create_access_token(user.id),
        user=UserOut.model_validate(user),
        workspaces=[WorkspaceOut.model_validate(w) for w in workspaces],
    )


@router.get("/me", response_model=MeResponse)
def me(
    user: User = Depends(get_current_user),
    x_workspace_id: str | None = Header(default=None, alias="X-Workspace-Id"),
    db: Session = Depends(get_db),
):
    workspaces = _workspaces_for(db, user.id)
    active = None
    if x_workspace_id:
        try:
            wanted = uuid.UUID(x_workspace_id)
        except ValueError:
            wanted = None
        if wanted and any(w.id == wanted for w in workspaces):
            active = wanted
    if active is None and workspaces:
        active = workspaces[0].id
    return MeResponse(
        user=UserOut.model_validate(user),
        workspaces=[WorkspaceOut.model_validate(w) for w in workspaces],
        active_workspace_id=active,
    )
