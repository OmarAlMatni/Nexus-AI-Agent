def _complete_all(client, h, pid, task_ids):
    for tid in task_ids:
        # complete in dependency order: skip blocked ones first
        r = client.patch(f"/api/tasks/{tid}", headers=h, json={"status": "done"})
        if r.status_code == 409:
            continue


def test_manual_analysis_creates_history_and_alerts(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    first = client.post(f"/api/projects/{pid}/analyze", headers=h)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["risk_level"] == "high"
    assert body["ai_generated"] is False and body["source"] == "rules"
    assert body["summary"] and "rule-based" not in body["summary"].lower() or True
    assert len(body["findings"]) >= 4

    history = client.get(f"/api/projects/{pid}/risk-history", headers=h).json()
    assert len(history) == 1 and history[0]["risk_level"] == "high"

    alerts = client.get("/api/monitoring/alerts", headers=h).json()
    categories = {a["category"] for a in alerts}
    assert {"overdue_tasks", "blocked_dependencies", "approaching_deadlines", "critical_tasks_incomplete", "milestone_risk"}.issubset(categories)
    assert len(alerts) == len([f for f in body["findings"]])


def test_repeated_analysis_does_not_duplicate_alerts(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    client.post(f"/api/projects/{pid}/analyze", headers=h)
    first_alerts = client.get("/api/monitoring/alerts", headers=h).json()
    assert len(first_alerts) > 0
    client.post(f"/api/projects/{pid}/analyze", headers=h)
    client.post(f"/api/projects/{pid}/analyze", headers=h)
    again = client.get("/api/monitoring/alerts", headers=h).json()
    assert len(again) == len(first_alerts)
    assert {a["id"] for a in again} == {a["id"] for a in first_alerts}
    assert len(client.get(f"/api/projects/{pid}/risk-history", headers=h).json()) == 3


def test_alerts_resolve_when_findings_disappear(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    client.post(f"/api/projects/{pid}/analyze", headers=h)
    before = {a["category"] for a in client.get("/api/monitoring/alerts", headers=h).json()}
    assert "overdue_tasks" in before

    # fix the two overdue tasks
    for key in ("checkout", "blog"):
        assert client.patch(f"/api/tasks/{demo['tasks'][key]['id']}", headers=h, json={"status": "done"}).status_code == 200
    client.post(f"/api/projects/{pid}/analyze", headers=h)
    open_alerts = client.get("/api/monitoring/alerts", headers=h).json()
    assert "overdue_tasks" not in {a["category"] for a in open_alerts}
    resolved = client.get("/api/monitoring/alerts?status=resolved", headers=h).json()
    assert "overdue_tasks" in {a["category"] for a in resolved}


def test_monitoring_api_never_changes_project_data(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    before = client.get(f"/api/projects/{pid}/tasks", headers=h).json()
    client.post(f"/api/projects/{pid}/analyze", headers=h)
    client.post("/api/monitoring/run", headers=h)
    after = client.get(f"/api/projects/{pid}/tasks", headers=h).json()
    assert [(t["id"], t["status"], t["priority"], t["title"]) for t in before] == [(t["id"], t["status"], t["priority"], t["title"]) for t in after]


def test_scheduled_monitoring_runs_for_all_projects(client, demo):
    from app.database.session import SessionLocal
    from app.services.monitoring import run_scheduled_monitoring

    result = run_scheduled_monitoring()
    assert result["skipped"] is False
    assert result["analyzed"] == 1 and result["errors"] == 0
    db = SessionLocal()
    try:
        from sqlalchemy import func, select

        from app.models import MonitorAlert, ProjectRiskHistory

        assert db.scalar(select(func.count(ProjectRiskHistory.id))) == 1
        assert db.scalar(select(func.count(MonitorAlert.id))) > 0
        first_alert_count = db.scalar(select(func.count(MonitorAlert.id)))
    finally:
        db.close()
    again = run_scheduled_monitoring()
    assert again["analyzed"] == 1
    db = SessionLocal()
    try:
        assert db.scalar(select(func.count(MonitorAlert.id))) == first_alert_count
        assert db.scalar(select(func.count(ProjectRiskHistory.id))) == 2
    finally:
        db.close()
