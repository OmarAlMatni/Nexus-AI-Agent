"""Project monitoring: deterministic health checks, risk history and deduplicated alerts.

The scheduler runs daily. Monitoring never changes project data.
"""
from datetime import datetime, timezone
import hashlib
import logging
import uuid
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.agents import llm
from app.core.config import settings
from app.models import MonitorAlert, Project, ProjectRiskHistory
from app.services.risk import compute_deterministic_assessment, deterministic_summary, load_project_tasks

logger = logging.getLogger("nexus.monitoring")


def _finding_key(project_id: uuid.UUID, finding: dict[str, Any]) -> str:
    raw = f"{project_id}:{finding['category']}:" + ",".join(sorted(str(x) for x in finding.get("affected_task_ids", [])))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]


def _alert_message(finding: dict[str, Any]) -> str:
    evidence = finding.get("evidence") or []
    detail = f" {evidence[0]}" if evidence else ""
    return f"{finding['title']}.{detail} Next step: {finding['recommended_next_step']}"


def analyze_project(
    db: Session,
    workspace_id: uuid.UUID,
    project_id: uuid.UUID,
    *,
    source: str = "manual",
    run_id: uuid.UUID | None = None,
    use_ai_summary: bool = True,
) -> dict[str, Any]:
    """Run deterministic checks for one project, store risk history and sync alerts."""
    project = db.scalar(select(Project).where(Project.id == project_id, Project.workspace_id == workspace_id))
    if project is None:
        from app.core.errors import NotFoundError

        raise NotFoundError("Project not found")
    tasks = load_project_tasks(db, workspace_id, project_id)
    assessment = compute_deterministic_assessment(project, tasks)
    summary = deterministic_summary(project.name, assessment)
    ai_generated = False
    if use_ai_summary and llm.llm_enabled():
        try:
            from app.agents import prompts
            import json

            payload = json.dumps(
                {"project": project.name, "risk_level": assessment["risk_level"], "score": assessment["score"], "metrics": assessment["metrics"], "findings": assessment["findings"]},
                default=str,
            )
            summary = llm.text_call(prompts.RISK_SUMMARY_SYSTEM, prompts.wrap_untrusted(payload)).strip()
            ai_generated = True
        except Exception as exc:
            logger.warning("AI risk summary failed for project %s: %s", project_id, exc)
    now = datetime.now(timezone.utc)
    history = ProjectRiskHistory(
        workspace_id=workspace_id,
        project_id=project_id,
        risk_level=assessment["risk_level"],
        score=assessment["score"],
        metrics=assessment["metrics"],
        findings=assessment["findings"],
        summary=summary,
        source=source,
        run_id=run_id,
    )
    db.add(history)

    # alerts: create new open alerts, refresh seen ones, resolve fixed ones
    findings = assessment["findings"]
    keys_now = {_finding_key(project_id, f): f for f in findings}
    open_alerts = list(
        db.scalars(select(MonitorAlert).where(MonitorAlert.project_id == project_id, MonitorAlert.status == "open")).all()
    )
    open_by_key = {a.finding_key: a for a in open_alerts}
    for key, finding in keys_now.items():
        existing = open_by_key.get(key)
        if existing is not None:
            existing.last_seen_at = now
            existing.severity = finding["severity"]
            existing.message = _alert_message(finding)
            existing.evidence = finding.get("evidence", [])
        else:
            db.add(
                MonitorAlert(
                    workspace_id=workspace_id,
                    project_id=project_id,
                    finding_key=key,
                    category=finding["category"],
                    severity=finding["severity"],
                    message=_alert_message(finding),
                    evidence=finding.get("evidence", []),
                    status="open",
                    last_seen_at=now,
                )
            )
    for key, alert in open_by_key.items():
        if key not in keys_now:
            alert.status = "resolved"
            alert.resolved_at = now

    db.commit()
    return {
        "project_id": project_id,
        "risk_level": assessment["risk_level"],
        "score": assessment["score"],
        "metrics": assessment["metrics"],
        "findings": findings,
        "summary": summary,
        "source": "ai" if ai_generated else "rules",
        "ai_generated": ai_generated,
        "generated_at": now,
        "history_id": history.id,
    }


def latest_health(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID) -> dict[str, Any] | None:
    row = db.scalar(
        select(ProjectRiskHistory)
        .where(ProjectRiskHistory.workspace_id == workspace_id, ProjectRiskHistory.project_id == project_id)
        .order_by(ProjectRiskHistory.created_at.desc())
        .limit(1)
    )
    if row is None:
        return None
    return {
        "project_id": row.project_id,
        "risk_level": row.risk_level,
        "score": row.score,
        "metrics": row.metrics,
        "findings": row.findings,
        "summary": row.summary,
        "source": "ai" if row.source in ("ai", "agent") else "rules",
        "ai_generated": row.source in ("manual_ai", "ai"),
        "generated_at": row.created_at,
    }


def risk_history(db: Session, workspace_id: uuid.UUID, project_id: uuid.UUID, limit: int = 20) -> list[ProjectRiskHistory]:
    return list(
        db.scalars(
            select(ProjectRiskHistory)
            .where(ProjectRiskHistory.workspace_id == workspace_id, ProjectRiskHistory.project_id == project_id)
            .order_by(ProjectRiskHistory.created_at.desc())
            .limit(limit)
        ).all()
    )


def list_alerts(db: Session, workspace_id: uuid.UUID, *, status: str | None = "open", project_id: uuid.UUID | None = None) -> list[MonitorAlert]:
    stmt = select(MonitorAlert).where(MonitorAlert.workspace_id == workspace_id).order_by(MonitorAlert.last_seen_at.desc())
    if status:
        stmt = stmt.where(MonitorAlert.status == status)
    if project_id:
        stmt = stmt.where(MonitorAlert.project_id == project_id)
    return list(db.scalars(stmt).all())


def run_scheduled_monitoring() -> dict[str, Any]:
    """Analyze all active projects of all workspaces. Safe to run repeatedly (alerts are deduplicated)."""
    from app.database.session import SessionLocal, engine

    db = SessionLocal()
    # The lock must be taken and released on the same connection. A Session releases
    # its connection on commit(), so use a dedicated connection for the advisory lock.
    lock_conn = engine.connect()
    analyzed = 0
    errors = 0
    try:
        # database-level guard against overlapping schedulers (multiple API instances)
        got_lock = lock_conn.execute(text("select pg_try_advisory_lock(:key)"), {"key": 918273645}).scalar()
        lock_conn.commit()
        if not got_lock:
            return {"skipped": True, "reason": "monitoring already running", "analyzed": 0, "proposals_expired": 0}
        expired = 0
        try:
            projects = list(db.scalars(select(Project).where(Project.status.in_(("active", "on_hold", "planning")))).all())
            for project in projects:
                try:
                    analyze_project(db, project.workspace_id, project.id, source="scheduled", use_ai_summary=False)
                    analyzed += 1
                except Exception:
                    db.rollback()
                    errors += 1
                    logger.exception("Scheduled analysis failed for project %s", project.id)
            try:
                from app.services import proposals as proposal_service

                expired = proposal_service.reconcile_proposals(db)
            except Exception:
                db.rollback()
                logger.exception("Proposal expiry sweep failed")
        finally:
            lock_conn.execute(text("select pg_advisory_unlock(:key)"), {"key": 918273645})
            lock_conn.commit()
        return {"skipped": False, "analyzed": analyzed, "errors": errors, "proposals_expired": expired}
    finally:
        lock_conn.close()
        db.close()


def create_scheduler():
    from apscheduler.schedulers.background import BackgroundScheduler
    from apscheduler.triggers.cron import CronTrigger

    scheduler = BackgroundScheduler(timezone="UTC")
    scheduler.add_job(
        run_scheduled_monitoring,
        CronTrigger(hour=settings.monitor_hour_utc, minute=0, timezone="UTC"),
        id="daily-project-monitoring",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    return scheduler


def next_run_time() -> datetime | None:
    return None
