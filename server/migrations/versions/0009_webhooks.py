"""Webhooks of trackers and the tickets they said had changed, and the trouble `tracker`
(ADR-0068).

Reviewed by hand. A downgrade drops both tables and fails while a job had the new trouble,
rather than deleting it.

Revision ID: 0009
Revises: 0008
Created: 2027-01-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_TROUBLES = "trouble IN ('docker', 'git', 'code-host', 'browser', 'claude', 'lock')"
NEW_TROUBLES = "trouble IN ('docker', 'git', 'code-host', 'browser', 'claude', 'lock', 'tracker')"
TICKET = "issue ~ '^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$'"
DELIVERIES = "webhook_deliveries"


def _troubles(condition: str) -> None:
    name = op.f("ck_troubles_trouble")
    op.drop_constraint(name, "troubles", type_="check")
    op.create_check_constraint(name, "troubles", condition)


def _create_webhooks() -> None:
    op.create_table(
        "webhooks",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("team_id", sa.UUID(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("source IN ('jira')", name=op.f("ck_webhooks_source")),
        sa.ForeignKeyConstraint(["team_id"], ["teams.id"], name=op.f("fk_webhooks_team_id_teams")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_webhooks")),
    )
    op.create_index("idx_webhooks_team", "webhooks", ["team_id"])


def _create_deliveries() -> None:
    op.create_table(
        DELIVERIES,
        sa.Column("position", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        sa.Column("webhook_id", sa.UUID(), nullable=False),
        sa.Column("delivery_hash", sa.CHAR(length=64), nullable=False),
        sa.Column("issue", sa.String(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "delivery_hash ~ '^[0-9a-f]{64}$'", name=op.f("ck_webhook_deliveries_delivery_hash_hex")
        ),
        sa.CheckConstraint(TICKET, name=op.f("ck_webhook_deliveries_issue")),
        sa.CheckConstraint(
            "kind IN ('changed', 'closed', 'deleted')", name=op.f("ck_webhook_deliveries_kind")
        ),
        sa.ForeignKeyConstraint(
            ["webhook_id"], ["webhooks.id"], name=op.f("fk_webhook_deliveries_webhook_id_webhooks")
        ),
        sa.PrimaryKeyConstraint("position", name=op.f("pk_webhook_deliveries")),
        sa.UniqueConstraint(
            "webhook_id",
            "delivery_hash",
            name=op.f("uq_webhook_deliveries_webhook_id_delivery_hash"),
        ),
    )
    op.create_index("idx_webhook_deliveries_issue", DELIVERIES, ["webhook_id", "issue", "position"])
    op.create_index("idx_webhook_deliveries_received", DELIVERIES, ["received_at"])


def upgrade() -> None:
    _troubles(NEW_TROUBLES)
    _create_webhooks()
    _create_deliveries()


def downgrade() -> None:
    _troubles(OLD_TROUBLES)
    for table in (DELIVERIES, "webhooks"):
        op.drop_table(table)
