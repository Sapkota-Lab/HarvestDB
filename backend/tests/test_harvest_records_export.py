import csv
import io
import json

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.core.security import get_current_user
from app.db.session import get_db
from app.main import app


@pytest.fixture
def client():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE fields (id INTEGER PRIMARY KEY, name TEXT)"))
        connection.execute(text("CREATE TABLE harvest_events (id INTEGER PRIMARY KEY, field_id INTEGER, harvest_date TEXT, harvest_number INTEGER)"))
        connection.execute(text("CREATE TABLE harvest_records (id INTEGER PRIMARY KEY, harvest_event_id INTEGER, plot_number TEXT, dynamic_data TEXT)"))
        connection.execute(text("INSERT INTO fields VALUES (1, 'South Farm')"))
        connection.execute(text("INSERT INTO harvest_events VALUES (1, 1, '2026-09-17', 2)"))
        connection.execute(
            text("INSERT INTO harvest_records VALUES (1, 1, 'A-1', :data)"),
            {"data": json.dumps({"weight": 12.5, "notes": "ripe, ready"})},
        )

    def database():
        with Session(engine) as session:
            yield session

    previous = app.dependency_overrides.get(get_db)
    previous_user = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_db] = database
    app.dependency_overrides[get_current_user] = lambda: object()
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        if previous_user is None:
            app.dependency_overrides.pop(get_current_user, None)
        else:
            app.dependency_overrides[get_current_user] = previous_user
        engine.dispose()


def test_export_returns_downloadable_csv_with_database_rows(client):
    response = client.get("/api/v1/exports/harvest-records.csv")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"] == 'attachment; filename="harvest_records.csv"'
    rows = list(csv.DictReader(io.StringIO(response.text)))
    assert len(rows) == 1
    assert rows[0]["field_name"] == "South Farm"
    assert rows[0]["harvest_date"] == "2026-09-17"
    assert rows[0]["plot_number"] == "A-1"
    assert json.loads(rows[0]["dynamic_data"]) == {"weight": 12.5, "notes": "ripe, ready"}
