"""The tests stage's words: a stage, three transitions and the test writer (ADR-0042).

Reviewed by hand: autogenerate does not see a changed CHECK. A downgrade fails while rows
hold the new words, rather than deleting them.

Revision ID: 0004
Revises: 0003
Created: 2026-12-28
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_STAGES = (
    "'intake', 'spec', 'spec-approval', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify'"
)
NEW_STAGES = "'intake', 'spec', 'spec-approval', 'tests', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify'"
OLD_AGENTS = "agent IN ('intake', 'spec-writer', 'builder', 'reviewer-code', 'reviewer-tests', 'reviewer-security', 'reviewer-ux', 'refuter', 'risk-assessor', 'verifier')"
NEW_AGENTS = "agent IN ('intake', 'spec-writer', 'test-writer', 'builder', 'reviewer-code', 'reviewer-tests', 'reviewer-security', 'reviewer-ux', 'refuter', 'risk-assessor', 'verifier')"
OLD_NAMES = "name IN ('intake.accepted', 'intake.needs-info', 'intake.rejected', 'spec.written', 'spec.approved', 'spec.changes-requested', 'build.done', 'gate.passed', 'gate.failed', 'review.passed', 'review.changes', 'risk.assessed', 'pr.opened', 'merge.done', 'verify.passed', 'verify.failed', 'verify.skipped', 'verify.waived', 'stage.failed', 'resume', 'cancel')"
NEW_NAMES = "name IN ('intake.accepted', 'intake.needs-info', 'intake.rejected', 'spec.written', 'spec.approved', 'spec.changes-requested', 'tests.written', 'build.done', 'build.disputed', 'gate.passed', 'gate.failed', 'review.passed', 'review.changes', 'review.tests-weak', 'risk.assessed', 'pr.opened', 'merge.done', 'verify.passed', 'verify.failed', 'verify.skipped', 'verify.waived', 'stage.failed', 'resume', 'cancel')"
STAGE_COLUMNS = (
    ("jobs", "stage"),
    ("agent_runs", "stage"),
    ("stage_transitions", "from_stage"),
    ("stage_transitions", "to_stage"),
)


def _check(table: str, column: str, condition: str) -> None:
    name = op.f(f"ck_{table}_{column}")
    op.drop_constraint(name, table, type_="check")
    op.create_check_constraint(name, table, condition)


def _stages(words: str) -> None:
    for table, column in STAGE_COLUMNS:
        _check(table, column, f"{column} IN ({words})")


def upgrade() -> None:
    _stages(NEW_STAGES)
    _check("agent_runs", "agent", NEW_AGENTS)
    _check("stage_transitions", "name", NEW_NAMES)


def downgrade() -> None:
    _check("stage_transitions", "name", OLD_NAMES)
    _check("agent_runs", "agent", OLD_AGENTS)
    _stages(OLD_STAGES)
