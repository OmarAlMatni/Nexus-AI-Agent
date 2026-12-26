def test_project_crud_and_archive(client, demo):
    h = demo["headers"]
    r = client.post("/api/projects", headers=h, json={"name": "Mobile App", "priority": "medium", "description": "Second project"})
    assert r.status_code == 201
    p = r.json()
    assert p["key"] == "MA" or len(p["key"]) >= 2
    assert p["status"] == "active"

    listing = client.get("/api/projects", headers=h)
    assert listing.status_code == 200
    assert any(x["id"] == p["id"] for x in listing.json())

    upd = client.patch(f"/api/projects/{p['id']}", headers=h, json={"name": "Mobile App v2", "status": "on_hold"})
    assert upd.status_code == 200
    assert upd.json()["name"] == "Mobile App v2" and upd.json()["status"] == "on_hold"

    bad = client.patch(f"/api/projects/{p['id']}", headers=h, json={"start_date": "2026-02-01", "due_date": "2026-01-01"})
    assert bad.status_code == 422

    arch = client.delete(f"/api/projects/{p['id']}", headers=h)
    assert arch.status_code == 200 and arch.json()["status"] == "archived"
    assert arch.json()["archived_at"] is not None
    again = client.delete(f"/api/projects/{p['id']}", headers=h)
    assert again.status_code == 409

    restore = client.post(f"/api/projects/{p['id']}/restore", headers=h)
    assert restore.status_code == 200 and restore.json()["status"] == "active"


def test_task_crud_and_status_transitions(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    r = client.post(f"/api/projects/{pid}/tasks", headers=h, json={"title": "Write release notes", "priority": "high", "assignee_id": demo["sam"]["user_id"]})
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["status"] == "todo" and t["assignee_name"] == "Sam Chen" and t["project_key"] == "WEB"

    done = client.patch(f"/api/tasks/{t['id']}", headers=h, json={"status": "done"})
    assert done.status_code == 200
    assert done.json()["status"] == "done" and done.json()["completed_at"] is not None

    reopened = client.patch(f"/api/tasks/{t['id']}", headers=h, json={"status": "in_progress", "priority": "urgent"})
    assert reopened.status_code == 200
    assert reopened.json()["completed_at"] is None and reopened.json()["priority"] == "urgent"

    dated = client.patch(f"/api/tasks/{t['id']}", headers=h, json={"due_date": "2026-12-31", "is_critical": True})
    assert dated.status_code == 200
    assert dated.json()["due_date"] == "2026-12-31" and dated.json()["is_critical"] is True

    detail = client.get(f"/api/tasks/{t['id']}", headers=h)
    assert detail.status_code == 200 and detail.json()["title"] == "Write release notes"

    deleted = client.delete(f"/api/tasks/{t['id']}", headers=h)
    assert deleted.status_code == 200
    assert client.get(f"/api/tasks/{t['id']}", headers=h).status_code == 404


def test_task_assignment_requires_workspace_member(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    r = client.post(f"/api/projects/{pid}/tasks", headers=h, json={"title": "Bad assignee", "assignee_id": "00000000-0000-0000-0000-000000000000"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


def test_my_tasks_lists_only_assigned_tasks(client, demo):
    r = client.get("/api/tasks", headers=demo["alex"]["headers"])
    assert r.status_code == 200
    titles = {t["title"] for t in r.json()}
    assert "Fix checkout on mobile" in titles
    assert "Migrate blog content" not in titles


def test_dependencies_block_completion_and_detect_cycles(client, demo):
    h = demo["headers"]
    tasks = demo["tasks"]
    # pricing depends on hero (in_review, not done) -> completing is blocked
    r = client.patch(f"/api/tasks/{tasks['pricing']['id']}", headers=h, json={"status": "done"})
    assert r.status_code == 409
    assert "blocked" in r.json()["error"]["message"].lower()

    blocked = client.get(f"/api/tasks/{tasks['pricing']['id']}", headers=h).json()
    assert blocked["is_blocked"] is True
    assert blocked["blocked_by"][0]["id"] == tasks["hero"]["id"]

    # self dependency
    r = client.post(f"/api/tasks/{tasks['hero']['id']}/dependencies", headers=h, json={"depends_on_task_id": tasks["hero"]["id"]})
    assert r.status_code == 422

    # duplicate dependency
    r = client.post(f"/api/tasks/{tasks['pricing']['id']}/dependencies", headers=h, json={"depends_on_task_id": tasks["hero"]["id"]})
    assert r.status_code == 409

    # circular: hero -> pricing -> hero
    r = client.post(f"/api/tasks/{tasks['hero']['id']}/dependencies", headers=h, json={"depends_on_task_id": tasks["pricing"]["id"]})
    assert r.status_code == 409
    assert "circular" in r.json()["error"]["message"].lower()

    # after hero is done, pricing can be completed
    assert client.patch(f"/api/tasks/{tasks['hero']['id']}", headers=h, json={"status": "done"}).status_code == 200
    r = client.patch(f"/api/tasks/{tasks['pricing']['id']}", headers=h, json={"status": "done"})
    assert r.status_code == 200 and r.json()["status"] == "done"

    # remove dependency
    r = client.delete(f"/api/tasks/{tasks['pricing']['id']}/dependencies/{tasks['hero']['id']}", headers=h)
    assert r.status_code == 200 and r.json()["depends_on"] == []


def test_task_mutations_bump_updated_at(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    created = client.post(f"/api/projects/{pid}/tasks", headers=h, json={"title": "Timestamp check task"}).json()
    tid = created["id"]
    qa_id = demo["tasks"]["qa"]["id"]

    moved = client.patch(f"/api/tasks/{tid}", headers=h, json={"status": "in_progress"}).json()
    assert moved["updated_at"] != created["updated_at"]

    added = client.post(f"/api/tasks/{tid}/dependencies", headers=h, json={"depends_on_task_id": qa_id}).json()
    assert added["updated_at"] != moved["updated_at"]

    removed = client.delete(f"/api/tasks/{tid}/dependencies/{qa_id}", headers=h).json()
    assert removed["updated_at"] != added["updated_at"]

    patched_deps = client.patch(f"/api/tasks/{tid}", headers=h, json={"depends_on": [qa_id]}).json()
    assert patched_deps["updated_at"] != removed["updated_at"]


def test_task_update_bumps_updated_at_without_manual_assignment(client, demo, db):
    """The model-layer onupdate bumps updated_at when service code does not set it."""
    import uuid

    from app.models import Task

    tid = uuid.UUID(demo["tasks"]["qa"]["id"])
    task = db.get(Task, tid)
    before = task.updated_at
    task.title = "QA navigation revised"
    db.commit()
    db.expire_all()
    after = db.get(Task, tid).updated_at
    assert after > before


def test_cross_project_dependency_rejected(client, demo):
    h = demo["headers"]
    other = client.post("/api/projects", headers=h, json={"name": "Other Project", "key": "OTH"}).json()
    other_task = client.post(f"/api/projects/{other['id']}/tasks", headers=h, json={"title": "Other task"}).json()
    r = client.post(f"/api/tasks/{demo['tasks']['hero']['id']}/dependencies", headers=h, json={"depends_on_task_id": other_task["id"]})
    assert r.status_code == 422


def test_comments_and_activity(client, demo):
    h = demo["headers"]
    tid = demo["tasks"]["checkout"]["id"]
    r = client.post(f"/api/tasks/{tid}/comments", headers=h, json={"body": "Reproduced on iOS Safari."})
    assert r.status_code == 201
    assert r.json()["author_name"] == "Owner One"
    assert client.post(f"/api/tasks/{tid}/comments", headers=h, json={"body": "   "}).status_code == 422
    comments = client.get(f"/api/tasks/{tid}/comments", headers=h).json()
    assert len(comments) == 1

    activity = client.get("/api/activity", headers=h).json()
    actions = [a["action"] for a in activity]
    assert "project.created" in actions
    assert "task.created" in actions
    assert "task.comment_added" in actions


def test_dashboard_metrics_are_computed_from_data(client, demo):
    h = demo["headers"]
    d = client.get("/api/dashboard", headers=h).json()
    totals = d["totals"]
    assert totals["active_projects"] == 1
    assert totals["total_tasks"] == 10
    assert totals["completed_tasks"] == 1
    assert totals["overdue_tasks"] == 2  # checkout (day -3), blog (day -1)
    assert totals["completion_percentage"] == 10.0
    assert totals["in_progress_tasks"] == 2
    # workload counts
    workload = {w["name"]: w for w in d["workload"]}
    assert workload["Alex Rivera"]["open_tasks"] == 6
    assert workload["Sam Chen"]["overdue"] == 1
    # insights come from the rule engine and reference real findings
    titles = " ".join(i["title"] for i in d["insights"])
    assert "overdue" in titles.lower()
    assert d["insights_source"] == "rules"
    # project progress point
    point = d["projects"][0]
    assert point["total"] == 10 and point["completed"] == 1 and point["progress"] == 10.0


def test_health_and_reports(client, demo):
    h = demo["headers"]
    pid = demo["project"]["id"]
    health = client.get(f"/api/projects/{pid}/health", headers=h)
    assert health.status_code == 200
    body = health.json()
    assert body["risk_level"] == "high"
    assert body["ai_generated"] is False
    cats = {f["category"] for f in body["findings"]}
    assert {"overdue_tasks", "blocked_dependencies", "approaching_deadlines", "workload_imbalance"}.issubset(cats)
    for f in body["findings"]:
        assert f["evidence"] and f["recommended_next_step"] and f["severity"]

    report = client.get("/api/reports/summary", headers=h)
    assert report.status_code == 200
    rb = report.json()
    assert rb["totals"]["tasks"] == 10
    assert rb["risk_distribution"]["high"] == 1
    assert rb["projects"][0]["completion_percentage"] == 10.0
