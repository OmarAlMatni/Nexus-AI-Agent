import pytest

from tests.conftest import signup


def test_signup_creates_user_and_workspace(client):
    r = client.post("/api/auth/signup", json={"email": "New@User.dev", "password": "password123", "full_name": "New User", "workspace_name": "Nova Team"})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["user"]["email"] == "new@user.dev"
    assert body["user"]["full_name"] == "New User"
    assert len(body["workspaces"]) == 1 and body["workspaces"][0]["name"] == "Nova Team"
    assert body["access_token"]
    assert "password" not in body["user"]


def test_signup_duplicate_email_conflict(client):
    signup(client, "dup@user.dev", "One")
    r = client.post("/api/auth/signup", json={"email": "dup@user.dev", "password": "password123", "full_name": "Two"})
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "conflict"


def test_signup_validation(client):
    r = client.post("/api/auth/signup", json={"email": "not-an-email", "password": "short", "full_name": ""})
    assert r.status_code == 422
    body = r.json()
    assert body["error"]["code"] == "validation_error"
    assert len(body["error"]["details"]) >= 2


def test_login_and_me(client):
    owner = signup(client, "login@user.dev", "Login User")
    r = client.post("/api/auth/login", json={"email": "login@user.dev", "password": "password123"})
    assert r.status_code == 200
    token = r.json()["access_token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "login@user.dev"
    assert me.json()["active_workspace_id"] == owner["workspace"]["id"]


def test_login_wrong_password(client):
    signup(client, "wrong@user.dev", "Wrong")
    r = client.post("/api/auth/login", json={"email": "wrong@user.dev", "password": "nottherightpassword"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorized"


def test_protected_routes_require_token(client):
    for path in ("/api/auth/me", "/api/projects", "/api/dashboard", "/api/ai/proposals"):
        r = client.get(path)
        assert r.status_code == 401, path
        assert r.json()["error"]["code"] == "unauthorized"


def test_invalid_token_rejected(client):
    r = client.get("/api/projects", headers={"Authorization": "Bearer not.a.validtoken"})
    assert r.status_code == 401


def test_prod_rejects_default_or_short_jwt_secret():
    from pydantic import ValidationError

    from app.core.config import DEFAULT_JWT_SECRET, Settings

    with pytest.raises(ValidationError) as exc:
        Settings(_env_file=None, env="prod", jwt_secret=DEFAULT_JWT_SECRET)
    assert "JWT_SECRET" in str(exc.value)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, env="prod", jwt_secret="x" * 31)
    ok = Settings(_env_file=None, env="prod", jwt_secret="x" * 32)
    assert ok.env == "prod"


def test_startup_refuses_prod_with_default_secret_but_starts_in_dev(client, monkeypatch):
    from fastapi.testclient import TestClient

    from app.core.config import DEFAULT_JWT_SECRET, Settings, settings
    from app.main import app

    dev = Settings(_env_file=None, env="dev", jwt_secret=DEFAULT_JWT_SECRET)
    assert dev.env == "dev"

    monkeypatch.setattr(settings, "env", "prod")
    monkeypatch.setattr(settings, "jwt_secret", DEFAULT_JWT_SECRET)
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        with TestClient(app):
            pass
