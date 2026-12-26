from typing import Literal

from pydantic import BaseModel, EmailStr, Field


class WorkspaceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class WorkspaceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class WorkspaceMemberAdd(BaseModel):
    email: EmailStr


class WorkspaceMemberRoleUpdate(BaseModel):
    role: Literal["admin", "member"]
