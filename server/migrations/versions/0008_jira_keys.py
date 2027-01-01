"""A job may be about a Jira ticket (ADR-0066): `jobs.issue` holds a GitHub number or a key.

Reviewed by hand. It rewrites the table once. A downgrade fails while a job has a key, rather
than deleting it.

Revision ID: 0008
Revises: 0007
Created: 2026-12-31
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ISSUE = "issue ~ '^([1-9][0-9]{0,9}|[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9})$'"


def upgrade() -> None:
    op.alter_column("jobs", "issue", type_=sa.String(), postgresql_using="issue::varchar")
    op.create_check_constraint(op.f("ck_jobs_issue"), "jobs", ISSUE)


def downgrade() -> None:
    op.drop_constraint(op.f("ck_jobs_issue"), "jobs", type_="check")
    op.alter_column("jobs", "issue", type_=sa.BigInteger(), postgresql_using="issue::bigint")
