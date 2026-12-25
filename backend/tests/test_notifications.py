import uuid

from app.models import MonitorAlert, User
from app.schemas.task import TaskCreate
from app.services import tasks as task_service
from tests.conftest import day, signup


def test_notification_feed_covers_all_sources(client, db, demo):
    owner = demo["owner"]
    owner_ws = uuid.UUID(owner["workspace"]["id"])
    project = demo["project"]
    project_id = uuid.UUID(project["id"])
    alex = demo["alex"]
    alex_id = uuid.UUID(alex["user_id"])

    db.add(
        MonitorAlert(
            workspace_id=owner_ws,
            project_id=project_id,
            finding_key="alert-1",
            category="overdue_tasks",
            severity="high",
            message="2 tasks are overdue. Prioritize the oldest one.",
            evidence=["Fix checkout on mobile"],
            status="open",
        )
    )
    db.commit()

    owner_row = db.get(User, uuid.UUID(owner["user"]["id"]))
    task_service.create_task(
        db,
        owner_ws,
        project_id,
        owner_row,
        TaskCreate(title="AI follow-up", assignee_id=alex_id, due_date=day(20)),
        source="agent",
    )

    newcomer = signup(client, "new@test.dev", "New Person", "New Space")
    invite_resp = client.post("/api/workspaces/members", headers=demo["headers"], json={"email": "new@test.dev"})
    assert invite_resp.status_code == 201, invite_resp.text
    invitation = invite_resp.json()

    feed_resp = client.get("/api/notifications", headers=alex["headers"])
    assert feed_resp.status_code == 200, feed_resp.text
    feed = feed_resp.json()
    types = {n["type"] for n in feed}
    assert {"alert", "task_deadline", "project_deadline", "agent_task"} <= types
    assert "invitation" not in types

    alert = next(n for n in feed if n["type"] == "alert")
    assert "Website Redesign" in alert["title"]
    assert "Overdue tasks alert" in alert["title"]
    assert alert["link"] == f"/projects/{project['id']}"
    assert alert["severity"] == "high"

    task_titles = [n["title"] for n in feed if n["type"] == "task_deadline"]
    assert any("Fix checkout on mobile" in t for t in task_titles)
    assert any("Launch pricing test" in t for t in task_titles)
    assert not any("Design pricing page" in t for t in task_titles)

    agent_item = next(n for n in feed if n["type"] == "agent_task")
    assert "AI follow-up" in agent_item["message"]
    assert agent_item["link"] == "/tasks"

    proj_item = next(n for n in feed if n["type"] == "project_deadline")
    assert proj_item["project_id"] == project["id"]
    assert "Website Redesign" in proj_item["title"]

    done = client.patch(f"/api/projects/{project['id']}", headers=demo["headers"], json={"status": "completed"})
    assert done.status_code == 200, done.text
    feed_after = client.get("/api/notifications", headers=alex["headers"]).json()
    completed = next(n for n in feed_after if n["type"] == "project_completed")
    assert completed["title"] == "Project completed: Website Redesign"
    assert completed["link"] == f"/projects/{project['id']}"
    assert completed["severity"] == "success"
    assert not any(n["type"] == "project_deadline" for n in feed_after)
    assert not any(n["type"] == "task_deadline" for n in feed_after)

    new_feed = client.get("/api/notifications", headers=newcomer["headers"]).json()
    inv_item = next(n for n in new_feed if n["type"] == "invitation")
    assert inv_item["invitation_id"] == invitation["id"]
    assert inv_item["workspace_name"] == "Acme"
    assert inv_item["title"] == "Invitation to join Acme"

    accepted = client.post(f"/api/workspaces/invitations/{invitation['id']}/accept", headers=newcomer["headers"])
    assert accepted.status_code == 200, accepted.text
    assert not any(n["type"] == "invitation" for n in client.get("/api/notifications", headers=newcomer["headers"]).json())

    assert client.get("/api/notifications").status_code == 401
