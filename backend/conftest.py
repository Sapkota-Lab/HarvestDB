import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config

os.environ["EMAIL_ALERTS"] = "false"

from app.core.config import settings
from app.core.security import get_current_user
from app.db.session import verify_test_db_connection
from app.main import app


@pytest.fixture(scope="session", autouse=True)
def migrations():
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parent / "migrations"))
    config.attributes["url"] = settings.testing_database_url
    if verify_test_db_connection():
        command.upgrade(config, "head")
    return config


@pytest.fixture(autouse=True)
def signed_in():
    app.dependency_overrides[get_current_user] = lambda: object()
    yield
    app.dependency_overrides.pop(get_current_user, None)
