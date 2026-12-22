import os

import pytest

os.environ["EMAIL_ALERTS"] = "false"

from app.core.security import get_current_user
from app.db.base import Base
from app.db.session import testengine, verify_test_db_connection
from app.main import app


@pytest.fixture(scope="session", autouse=True)
def create_tables():
    if verify_test_db_connection():
        Base.metadata.create_all(testengine)


@pytest.fixture(autouse=True)
def signed_in():
    app.dependency_overrides[get_current_user] = lambda: object()
    yield
    app.dependency_overrides.pop(get_current_user, None)
