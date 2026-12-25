import os
import sys
import uuid
from datetime import date, timedelta

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

# Configure the test environment BEFORE importing the app.
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", "postgresql+psycopg://nexus:nexus@127.0.0.1:5432/nexus_test")
os.environ["ENVIRONMENT"] = "test"
os.environ["JWT_SECRET"] = "test-secret-key-not-for-production"
os.environ["GEMINI_API_KEY"] = ""
os.environ["LLM_MODE"] = "offline"
os.environ["MONITOR_ENABLED"] = "false"
os.environ["AI_RATE_LIMIT_PER_MINUTE"] = "10000"
os.environ["PROPOSAL_TTL_HOURS"] = "24"

from sqlalchemy import text  # noqa: E402

from app.core.rate_limit import rate_limiter  # noqa: E402
from app.database.session import SessionLocal, engine  # noqa: E402
from app.models import Base  # noqa: E402

TODAY = date.today()


def day(offset: int) -> date:
    return TODAY + timedelta(days=offset)


@pytest.fixture(scope="session", autouse=True)
def _schema():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture(autouse=True)
def _clean_db():
    tables = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE TABLE {tables} RESTART IDENTITY CASCADE"))
    rate_limiter.reset()
    yield


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as c:
        yield c


@pytest.fixture()
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


def signup(client, email: str, name: str, workspace: str = "Test Workspace", password: str = "password123"):
    r = client.post("/api/auth/signup", json={"email": email, "password": password, "full_name": name, "workspace_name": workspace})
    assert r.status_code == 201, r.text
    body = r.json()
    return {
        "user": body["user"],
        "workspace": body["workspaces"][0],
        "headers": {"Authorization": f"Bearer {body['access_token']}", "X-Workspace-Id": body["workspaces"][0]["id"]},
    }


def add_member(client, owner_headers: dict, owner_info: dict, email: str, name: str):
    """Create a second user and add them to the owner's workspace (simulates an invitation)."""
    from app.core.security import hash_password
    from app.models import User, WorkspaceMember

    session = SessionLocal()
    try:
        user = User(email=email, full_name=name, password_hash=hash_password("password123"), avatar_color="#3B82F6")
        session.add(user)
        session.flush()
        session.add(WorkspaceMember(workspace_id=uuid.UUID(owner_info["workspace"]["id"]), user_id=user.id, role="member"))
        session.commit()
        user_id = str(user.id)
    finally:
        session.close()
    r = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert r.status_code == 200, r.text
    return {
        "user": r.json()["user"],
        "user_id": user_id,
        "headers": {"Authorization": f"Bearer {r.json()['access_token']}", "X-Workspace-Id": owner_info["workspace"]["id"]},
    }


def read_sse(response) -> list[dict]:
    import json

    events = []
    for line in response.iter_lines():
        if isinstance(line, bytes):
            line = line.decode("utf-8")
        if line.startswith("data: "):
            events.append(json.loads(line[6:]))
    return events


def chat(client, headers, message: str, conversation_id: str | None = None, project_id: str | None = None) -> list[dict]:
    payload = {"message": message}
    if conversation_id:
        payload["conversation_id"] = conversation_id
    if project_id:
        payload["project_id"] = project_id
    r = client.post("/api/ai/chat", headers=headers, json=payload)
    assert r.status_code == 200, r.text
    return read_sse(r)


def done_event(events: list[dict]) -> dict:
    return [e for e in events if e.get("type") == "done"][-1]


@pytest.fixture()
def demo(client):
    """Owner + 3 members + one project with overdue, blocked and healthy tasks."""
    owner = signup(client, "owner@test.dev", "Owner One", "Acme")
    h = owner["headers"]
    alex = add_member(client, h, owner, "alex@test.dev", "Alex Rivera")
    sam = add_member(client, h, owner, "sam@test.dev", "Sam Chen")
    priya = add_member(client, h, owner, "priya@test.dev", "Priya Patel")

    r = client.post(
        "/api/projects",
        headers=h,
        json={"name": "Website Redesign", "key": "WEB", "description": "Main site rebuild", "priority": "high", "due_date": day(5).isoformat()},
    )
    assert r.status_code == 201, r.text
    project = r.json()

    def task(title, **kw):
        payload = {"title": title, **kw}
        resp = client.post(f"/api/projects/{project['id']}/tasks", headers=h, json=payload)
        assert resp.status_code == 201, resp.text
        return resp.json()

    t1 = task("Fix checkout on mobile", assignee_id=alex["user_id"], priority="urgent", due_date=day(-3).isoformat(), status="in_progress", is_critical=True)
    t2 = task("Migrate blog content", assignee_id=sam["user_id"], priority="medium", due_date=day(-1).isoformat())
    t3 = task("Finalize hero copy", assignee_id=priya["user_id"], priority="high", due_date=day(1).isoformat(), status="in_review")
    t4 = task("QA navigation", assignee_id=sam["user_id"], priority="medium", due_date=day(2).isoformat())
    t5 = task("Launch pricing test", assignee_id=alex["user_id"], priority="high", due_date=day(3).isoformat(), depends_on=[t3["id"]])
    t6 = task("Design pricing page", assignee_id=alex["user_id"], priority="high", due_date=day(8).isoformat(), status="in_progress")
    t7 = task("Set up analytics", assignee_id=priya["user_id"], priority="medium", due_date=day(-6).isoformat(), status="done")
    t8 = task("Wireframe dashboard", assignee_id=alex["user_id"], priority="medium", due_date=day(10).isoformat())
    t9 = task("Accessibility audit", assignee_id=alex["user_id"], priority="high", due_date=day(12).isoformat(), is_critical=True)
    t10 = task("Compress hero images", assignee_id=alex["user_id"], priority="low", due_date=day(14).isoformat())
    return {
        "owner": owner,
        "headers": h,
        "alex": alex,
        "sam": sam,
        "priya": priya,
        "project": project,
        "tasks": {"checkout": t1, "blog": t2, "hero": t3, "qa": t4, "pricing": t5, "design": t6, "analytics": t7, "wireframe": t8, "a11y": t9, "images": t10},
    }
