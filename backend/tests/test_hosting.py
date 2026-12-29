from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from app.core.config import Settings, settings
from app.main import create_app

TEST_ENDPOINTS = ["/api/v1/test-db", "/api/v1/exports/test-harvest-records.csv"]
ALERT = "app.core.logging_config.notification_service.send_critical_alert"


@pytest.fixture(autouse=True)
def clear_alert_settings(monkeypatch):
    for name in ("BIRD_API_KEY", "ALERT_EMAIL_TO", "EMAIL_ALERTS"):
        monkeypatch.delenv(name, raising=False)


def test_health_works_without_logging_in():
    response = TestClient(create_app()).get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.parametrize("path", TEST_ENDPOINTS)
def test_test_database_endpoints_are_off_in_production(monkeypatch, path):
    assert TestClient(create_app()).get(path).status_code == 401
    monkeypatch.setattr(settings, "app_env", "production")
    assert TestClient(create_app()).get(path).status_code == 404


def test_allowed_origins_come_from_settings(monkeypatch):
    monkeypatch.setattr(settings, "allowed_origins", ["https://harvest.example.com"])
    client = TestClient(create_app())

    allowed = client.get("/api/v1/health", headers={"Origin": "https://harvest.example.com"})
    blocked = client.get("/api/v1/health", headers={"Origin": "http://localhost:5173"})
    assert allowed.headers["access-control-allow-origin"] == "https://harvest.example.com"
    assert "access-control-allow-origin" not in blocked.headers


def test_allowed_origins_are_read_from_the_environment(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", '["https://harvest.example.com"]')
    assert Settings(_env_file=None, secret_key="x").allowed_origins == ["https://harvest.example.com"]


def test_alert_settings_are_only_required_when_alerts_are_on():
    assert Settings(_env_file=None, secret_key="x").email_alerts is False
    with pytest.raises(ValidationError, match="BIRD_API_KEY") as error:
        Settings(_env_file=None, secret_key="private-key", email_alerts=True)
    assert "private-key" not in str(error.value)


@pytest.mark.parametrize("error, status", [
    (OperationalError("SELECT private_data", {}, Exception("private_data")), 503),
    (RuntimeError("private_data"), 500),
])
def test_server_errors_send_an_alert_without_details(error, status):
    app = create_app()

    @app.get("/broken")
    def broken():
        raise error

    with patch(ALERT) as send_alert:
        response = TestClient(app, raise_server_exceptions=False).get("/broken")

    assert response.status_code == status
    send_alert.assert_called_once()
    message = send_alert.call_args.kwargs["message"]
    assert "GET /broken" in message
    assert "private_data" not in message + response.text
