"""proposal stale state

Revision ID: e4f5a6b7c8d9
Revises: d7a1c9f2b3e4
Create Date: 2026-12-25 13:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'e4f5a6b7c8d9'
down_revision: Union[str, None] = 'd7a1c9f2b3e4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('agent_proposals', sa.Column('expected_updated_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('agent_proposals', 'expected_updated_at')
