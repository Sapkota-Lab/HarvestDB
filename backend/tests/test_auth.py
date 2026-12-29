import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.security import ALGORITHM, create_access_token, get_current_user, hash_password
from app.db.session import get_db
from app.main import app
from app.models.user import User

EMAIL = "student@example.com"
PASSWORD = "correct-password"


@pytest.fixture()
def database():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    User.__table__.create(engine)
    with Session(engine) as db:
        db.add(User(id=1, email=EMAIL, hashed_password=hash_password(PASSWORD)))
        db.commit()
        yield db
    engine.dispose()


@pytest.fixture()
def client(database, signed_in):
    app.dependency_overrides.pop(get_current_user)
    app.dependency_overrides[get_db] = lambda: database
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.pop(get_db)


def _login(client, email=EMAIL, password=PASSWORD):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def _get_me(client, token):
    return client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})


def test_login_token_works_on_protected_routes(client):
    response = _login(client)
    assert response.status_code == 200
    token = response.json()["access_token"]

    response = _get_me(client, token)
    assert response.status_code == 200
    assert response.json() == {"id": 1, "email": EMAIL, "is_active": True}


@pytest.mark.parametrize("email, password", [
    (EMAIL, "wrong-password"),
    ("unknown@example.com", PASSWORD),
])
def test_login_rejects_wrong_credentials(client, email, password):
    response = _login(client, email, password)
    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid email or password"


def test_inactive_user_cannot_log_in_or_use_an_old_token(client, database):
    token = _login(client).json()["access_token"]
    database.get(User, 1).is_active = False
    database.commit()

    assert _login(client).status_code == 401
    assert _get_me(client, token).status_code == 401


def test_expired_token_is_rejected(client, monkeypatch):
    monkeypatch.setattr(settings, "access_token_expire_minutes", -1)
    assert _get_me(client, create_access_token("1")).status_code == 401


def test_token_signed_with_another_key_is_rejected(client):
    claims = jwt.decode(create_access_token("1"), options={"verify_signature": False})
    token = jwt.encode(claims, "another-key" * 3, algorithm=ALGORITHM)
    assert _get_me(client, token).status_code == 401


def test_token_without_an_expiration_is_rejected(client):
    token = jwt.encode({"sub": "1"}, settings.secret_key, algorithm=ALGORITHM)
    assert _get_me(client, token).status_code == 401


def test_malformed_token_is_rejected(client):
    assert _get_me(client, "not-a-token").status_code == 401


@pytest.mark.parametrize("path", [
    "/auth/me",
    "/fields/",
    "/harvests/",
    "/harvest-records/",
    "/harvest-records/1/images",
    "/exports/harvest-records.csv",
    "/seeds/",
])
def test_routes_require_a_token(client, path):
    assert client.get(f"/api/v1{path}").status_code == 401
