"""freshness invariants

Revision ID: f5a6b7c8d9e0
Revises: e4f5a6b7c8d9
Create Date: 2026-12-26 12:00:00.000000
"""
from typing import Sequence, Union

from alembic import op

revision: str = 'f5a6b7c8d9e0'
down_revision: Union[str, None] = 'e4f5a6b7c8d9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Legacy live update_task proposals without a freshness snapshot are stale.
    # The existing reconcile_proposals sweep finalizes their paused runs.
    op.execute(
        "UPDATE agent_proposals SET status='stale' "
        "WHERE tool_name='update_task' AND status='pending' AND expected_updated_at IS NULL"
    )
    op.create_check_constraint(
        "ck_agent_proposals_update_snapshot",
        "agent_proposals",
        "tool_name <> 'update_task' OR status <> 'pending' OR expected_updated_at IS NOT NULL",
    )


def downgrade() -> None:
    op.drop_constraint("ck_agent_proposals_update_snapshot", "agent_proposals", type_="check")
