"""Add the indexes and rules that the models expect

Revision ID: 0002
Revises: 0001
"""
from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

INDEXES = [
    ("fields", "id"),
    ("harvest_events", "id"),
    ("harvest_events", "field_id"),
    ("harvest_events", "harvest_date"),
    ("harvest_records", "id"),
    ("harvest_records", "harvest_event_id"),
    ("harvest_records", "plot_number"),
    ("record_images", "id"),
    ("record_images", "harvest_record_id"),
    ("seed_inventory", "id"),
    ("seed_inventory", "crop_type"),
    ("users", "id"),
]


def upgrade() -> None:
    for table in ("fields", "harvest_events"):
        op.add_column(
            table,
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            if_not_exists=True,
        )

    for table in ("harvest_records", "record_images"):
        op.execute(f"UPDATE {table} SET created_at = now() WHERE created_at IS NULL")
        op.alter_column(table, "created_at", nullable=False)

    for table, column in INDEXES:
        op.create_index(f"ix_{table}_{column}", table, [column], if_not_exists=True)

    op.create_index("ix_users_email", "users", ["email"], unique=True, if_not_exists=True)
    op.create_index("ix_fields_name", "fields", ["name"], unique=True, if_not_exists=True)
    op.drop_constraint("fields_name_key", "fields", if_exists=True)


def downgrade() -> None:
    # Everything added above works with the older code, so nothing is removed.
    pass
