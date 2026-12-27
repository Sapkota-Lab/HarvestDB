"""Create the original tables

Databases made before migrations already have some or all of these tables,
so any table that exists is left alone.

Revision ID: 0001
Revises:
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    existing = sa.inspect(op.get_bind()).get_table_names()

    if "fields" not in existing:
        op.create_table(
            "fields",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("name", sa.String(128), nullable=False),
            sa.Column("location", sa.String(255)),
            sa.Column("description", sa.String(2048)),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
            sa.UniqueConstraint("name", name="fields_name_key"),
        )

    if "harvest_events" not in existing:
        op.create_table(
            "harvest_events",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("field_id", sa.Integer(), sa.ForeignKey("fields.id"), nullable=False),
            sa.Column("harvest_date", sa.Date(), nullable=False),
            sa.Column("harvest_number", sa.Integer()),
            sa.Column("notes", sa.String(2048)),
            sa.Column("created_at", sa.DateTime(), server_default=sa.func.now()),
        )

    if "harvest_records" not in existing:
        op.create_table(
            "harvest_records",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("harvest_event_id", sa.Integer(), sa.ForeignKey("harvest_events.id"), nullable=False),
            sa.Column("plot_number", sa.String(64), nullable=False),
            sa.Column("dynamic_data", postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        )

    if "record_images" not in existing:
        op.create_table(
            "record_images",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column(
                "harvest_record_id",
                sa.Integer(),
                sa.ForeignKey("harvest_records.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("data", sa.LargeBinary(), nullable=False),
            sa.Column("original_filename", sa.String(255)),
            sa.Column("content_type", sa.String(64), nullable=False),
            sa.Column("size_bytes", sa.BigInteger(), nullable=False),
            sa.Column("category", sa.String(32), server_default="Other", nullable=False),
            sa.Column("caption", sa.String(512)),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        )

    if "seed_inventory" not in existing:
        op.create_table(
            "seed_inventory",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("crop_type", sa.String(100), nullable=False),
            sa.Column("variety_name", sa.String(150)),
            sa.Column("breeding_line", sa.String(150)),
            sa.Column("seed_weight_g", sa.Numeric(12, 4)),
            sa.Column("seed_count", sa.Integer()),
            sa.Column("date_recorded", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.Column("notes", sa.Text()),
            sa.CheckConstraint("seed_weight_g >= 0", name="check_seed_weight"),
            sa.CheckConstraint("seed_count >= 0", name="check_seed_count"),
        )

    if "users" not in existing:
        op.create_table(
            "users",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("email", sa.String(255), nullable=False),
            sa.Column("hashed_password", sa.String(255), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        )


def downgrade() -> None:
    raise RuntimeError("Undoing the first migration would delete every table and its data.")
