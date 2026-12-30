"""How agents' work was judged (ADR-0064): what became of each lens's findings, and whether
the form of an agent's document was right.

Reviewed by hand. A downgrade drops both tables and fails while events hold the new words,
rather than deleting them.

Revision ID: 0007
Revises: 0006
Created: 2026-12-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STAGES = "stage IN ('intake', 'spec', 'spec-approval', 'tests', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify')"
AGENTS = "agent IN ('intake', 'spec-writer', 'test-writer', 'builder', 'reviewer-code', 'reviewer-tests', 'reviewer-security', 'reviewer-ux', 'refuter', 'risk-assessor', 'verifier')"
OLD_TYPES = "type IN ('job.created', 'job.transition', 'agent.finished', 'verdict.recorded', 'checks.finished', 'trouble.recorded')"
NEW_TYPES = "type IN ('job.created', 'job.transition', 'agent.finished', 'verdict.recorded', 'checks.finished', 'trouble.recorded', 'findings.settled', 'answer.checked')"


def _types(condition: str) -> None:
    name = op.f("ck_job_events_type")
    op.drop_constraint(name, "job_events", type_="check")
    op.create_check_constraint(name, "job_events", condition)


def _detail_table(name: str, *columns: sa.Column[object] | sa.CheckConstraint) -> None:
    op.create_table(
        name,
        sa.Column("position", sa.BigInteger(), autoincrement=False, nullable=False),
        *columns,
        sa.ForeignKeyConstraint(
            ["position"], ["job_events.position"], name=op.f(f"fk_{name}_position_job_events")
        ),
        sa.PrimaryKeyConstraint("position", name=op.f(f"pk_{name}")),
    )


def upgrade() -> None:
    _types(NEW_TYPES)
    _detail_table(
        "settled_findings",
        sa.Column("lens", sa.String(), nullable=False),
        sa.Column("review_round", sa.Integer(), nullable=False),
        sa.Column("blockers", sa.Integer(), nullable=False),
        sa.Column("majors", sa.Integer(), nullable=False),
        sa.Column("minors", sa.Integer(), nullable=False),
        sa.Column("refuted", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "lens IN ('code', 'tests', 'security', 'ux')", name=op.f("ck_settled_findings_lens")
        ),
        sa.CheckConstraint(
            "refuted <= blockers + majors", name=op.f("ck_settled_findings_refuted")
        ),
        sa.CheckConstraint(
            "least(blockers, majors, minors, refuted) >= 0", name=op.f("ck_settled_findings_counts")
        ),
    )
    _detail_table(
        "checked_answers",
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("agent", sa.String(), nullable=False),
        sa.Column("accepted", sa.Boolean(), nullable=False),
        sa.CheckConstraint(STAGES, name=op.f("ck_checked_answers_stage")),
        sa.CheckConstraint(AGENTS, name=op.f("ck_checked_answers_agent")),
    )


def downgrade() -> None:
    _types(OLD_TYPES)
    for table in ("checked_answers", "settled_findings"):
        op.drop_table(table)
