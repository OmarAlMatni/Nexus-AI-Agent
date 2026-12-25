from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_membership
from app.database.session import get_db
from app.models import User, WorkspaceMember
from app.schemas.common import NotificationOut
from app.services.notifications import build_notifications

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("", response_model=list[NotificationOut])
def list_notifications(
    user: User = Depends(get_current_user),
    member: WorkspaceMember = Depends(get_membership),
    db: Session = Depends(get_db),
):
    return build_notifications(db, user, member.workspace_id)
