from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine

import app.models
from app.core.config import settings
from app.db.base import Base

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name, disable_existing_loggers=False)

# The tests pass their own URL so they migrate the test database instead.
engine = create_engine(config.attributes.get("url", settings.database_url))

with engine.connect() as connection:
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()

engine.dispose()
