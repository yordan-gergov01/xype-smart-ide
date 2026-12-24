"""The verify stage's words: four transitions and the verifier agent (ADR-0052).

Reviewed by hand: autogenerate does not see a changed CHECK. A downgrade fails while rows
hold the new words, rather than deleting them.

Revision ID: 0003
Revises: 0002
Created: 2026-12-24
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_AGENTS = "agent IN ('intake', 'spec-writer', 'builder', 'reviewer-code', 'reviewer-tests', 'reviewer-security', 'reviewer-ux', 'refuter', 'risk-assessor')"
NEW_AGENTS = "agent IN ('intake', 'spec-writer', 'builder', 'reviewer-code', 'reviewer-tests', 'reviewer-security', 'reviewer-ux', 'refuter', 'risk-assessor', 'verifier')"
OLD_NAMES = "name IN ('intake.accepted', 'intake.needs-info', 'intake.rejected', 'spec.written', 'spec.approved', 'spec.changes-requested', 'build.done', 'gate.passed', 'gate.failed', 'review.passed', 'review.changes', 'risk.assessed', 'pr.opened', 'merge.done', 'stage.failed', 'resume', 'cancel')"
NEW_NAMES = "name IN ('intake.accepted', 'intake.needs-info', 'intake.rejected', 'spec.written', 'spec.approved', 'spec.changes-requested', 'build.done', 'gate.passed', 'gate.failed', 'review.passed', 'review.changes', 'risk.assessed', 'pr.opened', 'merge.done', 'verify.passed', 'verify.failed', 'verify.skipped', 'verify.waived', 'stage.failed', 'resume', 'cancel')"


def _check(table: str, column: str, condition: str) -> None:
    name = op.f(f"ck_{table}_{column}")
    op.drop_constraint(name, table, type_="check")
    op.create_check_constraint(name, table, condition)


def upgrade() -> None:
    _check("agent_runs", "agent", NEW_AGENTS)
    _check("stage_transitions", "name", NEW_NAMES)


def downgrade() -> None:
    _check("stage_transitions", "name", OLD_NAMES)
    _check("agent_runs", "agent", OLD_AGENTS)
