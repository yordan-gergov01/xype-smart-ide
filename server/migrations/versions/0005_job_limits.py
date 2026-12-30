"""The words of a job's limits and of checks that are run again (ADR-0061).

Reviewed by hand: autogenerate does not see a changed CHECK. A downgrade fails while rows
hold the new words, rather than deleting them.

Revision ID: 0005
Revises: 0004
Created: 2026-12-30
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_NAMES = "name IN ('intake.accepted', 'intake.needs-info', 'intake.rejected', 'spec.written', 'spec.approved', 'spec.changes-requested', 'tests.written', 'build.done', 'build.disputed', 'gate.passed', 'gate.failed', 'review.passed', 'review.changes', 'review.tests-weak', 'risk.assessed', 'pr.opened', 'merge.done', 'verify.passed', 'verify.failed', 'verify.skipped', 'verify.waived', 'stage.failed', 'resume', 'cancel')"
NEW_NAMES = "name IN ('intake.accepted', 'intake.needs-info', 'intake.rejected', 'spec.written', 'spec.approved', 'spec.changes-requested', 'tests.written', 'build.done', 'build.disputed', 'gate.passed', 'gate.failed', 'review.passed', 'review.changes', 'review.tests-weak', 'risk.assessed', 'pr.opened', 'merge.done', 'verify.passed', 'verify.failed', 'verify.skipped', 'verify.waived', 'stage.failed', 'limit.reached', 'limit.raised', 'checks.again', 'resume', 'cancel')"


def _names(condition: str) -> None:
    name = op.f("ck_stage_transitions_name")
    op.drop_constraint(name, "stage_transitions", type_="check")
    op.create_check_constraint(name, "stage_transitions", condition)


def upgrade() -> None:
    _names(NEW_NAMES)


def downgrade() -> None:
    _names(OLD_NAMES)
