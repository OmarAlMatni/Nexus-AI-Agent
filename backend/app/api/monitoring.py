import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_membership
from app.database.session import get_db
from app.models import MonitorAlert, WorkspaceMember
from app.schemas.dashboard import HealthOut
from app.services import monitoring as monitoring_service
from app.services.risk import assess_project, deterministic_summary

router = APIRouter(tags=["monitoring"])


@router.get("/projects/{project_id}/health", response_model=HealthOut)
def project_health(project_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    assessment = assess_project(db, member.workspace_id, project_id)
    return HealthOut(
        project_id=project_id,
        risk_level=assessment["risk_level"],
        score=assessment["score"],
        metrics=assessment["metrics"],
        findings=assessment["findings"],
        summary=deterministic_summary(assessment["project_name"], assessment),
        source="rules",
        ai_generated=False,
        generated_at=None,
    )


@router.post("/projects/{project_id}/analyze", response_model=HealthOut)
def analyze_project(project_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    result = monitoring_service.analyze_project(db, member.workspace_id, project_id, source="manual", use_ai_summary=True)
    return HealthOut(
        project_id=project_id,
        risk_level=result["risk_level"],
        score=result["score"],
        metrics=result["metrics"],
        findings=result["findings"],
        summary=result["summary"],
        source=result["source"],
        ai_generated=result["ai_generated"],
        generated_at=result["generated_at"],
    )


@router.get("/projects/{project_id}/risk-history")
def risk_history(project_id: uuid.UUID, member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    assess_project(db, member.workspace_id, project_id)  # 404 if project not in workspace
    rows = monitoring_service.risk_history(db, member.workspace_id, project_id)
    return [
        {
            "id": row.id,
            "risk_level": row.risk_level,
            "score": row.score,
            "summary": row.summary,
            "source": row.source,
            "findings": row.findings,
            "metrics": row.metrics,
            "created_at": row.created_at,
        }
        for row in rows
    ]


@router.get("/monitoring/alerts")
def list_alerts(
    status: str | None = Query(default="open"),
    project_id: uuid.UUID | None = Query(default=None),
    member: WorkspaceMember = Depends(get_membership),
    db: Session = Depends(get_db),
):
    alerts = monitoring_service.list_alerts(db, member.workspace_id, status=status, project_id=project_id)
    return [
        {
            "id": a.id,
            "project_id": a.project_id,
            "category": a.category,
            "severity": a.severity,
            "message": a.message,
            "evidence": a.evidence,
            "status": a.status,
            "last_seen_at": a.last_seen_at,
            "created_at": a.created_at,
        }
        for a in alerts
    ]


@router.post("/monitoring/run")
def run_monitoring_now(member: WorkspaceMember = Depends(get_membership), db: Session = Depends(get_db)):
    """Analyze all active projects of the current workspace now (the scheduled job runs for all workspaces daily)."""
    from sqlalchemy import select
    from app.models import Project

    projects = db.scalars(
        select(Project).where(Project.workspace_id == member.workspace_id, Project.status.in_(("active", "on_hold", "planning")))
    ).all()
    results = []
    for p in projects:
        r = monitoring_service.analyze_project(db, member.workspace_id, p.id, source="manual", use_ai_summary=False)
        results.append({"project_id": p.id, "risk_level": r["risk_level"], "score": r["score"], "findings": len(r["findings"])})
    return {"analyzed": len(results), "results": results}
