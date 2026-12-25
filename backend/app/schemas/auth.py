import uuid
from pydantic import BaseModel, EmailStr, Field

from app.schemas.common import UserOut, WorkspaceOut


class SignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)
    workspace_name: str = Field(min_length=1, max_length=120, default="My Workspace")


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut
    workspaces: list[WorkspaceOut]


class MeResponse(BaseModel):
    user: UserOut
    workspaces: list[WorkspaceOut]
    active_workspace_id: uuid.UUID | None = None
