import pytest
from alembic import command

from app.db.session import verify_test_db_connection


def test_migrations_match_models(migrations):
    if not verify_test_db_connection():
        pytest.skip("Test database is not available")
    command.check(migrations)
