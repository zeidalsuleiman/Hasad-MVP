"""Add irrigation_status column to farms

Revision ID: 007
Revises: 006
Create Date: 2026-04-23

Adds a boolean flag to the farms table so the AI agent can record whether
irrigation has been started or stopped via the toggle_irrigation_system tool.
Defaults to false (off) for all existing and new rows.
"""
from alembic import op
import sqlalchemy as sa

revision = '007'
down_revision = '006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'farms',
        sa.Column('irrigation_status', sa.Boolean(), nullable=False, server_default='false'),
    )


def downgrade() -> None:
    op.drop_column('farms', 'irrigation_status')
