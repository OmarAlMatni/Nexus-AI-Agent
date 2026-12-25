import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_membership
from app.database.session import get_db
from app.models import WorkspaceMember
from app.schemas.dashboard import ActivityItem, DashboardOut
from app.services.activity import list_activity
from app.services.dashboard import get_dashboard, portfolio_report

router = APIRouter(tags=["dashboard"])


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    return get_dashboard(db, member.workspace_id)


@router.get("/activity", response_model=list[ActivityItem])
def activity(
    limit: int = Query(default=30, ge=1, le=200),
    entity_type: str | None = Query(default=None),
    entity_id: uuid.UUID | None = Query(default=None),
    member: WorkspaceMember = Depends(get_membership),
    db: Session = Depends(get_db),
):
    return list_activity(db, member.workspace_id, limit=limit, entity_type=entity_type, entity_id=entity_id)


@router.get("/reports/summary")
def reports_summary(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    return portfolio_report(db, member.workspace_id)
