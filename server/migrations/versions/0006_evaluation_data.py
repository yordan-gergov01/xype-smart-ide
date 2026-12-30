"""What the evaluation of the factory counts (ADR-0064): tool calls, repeated requests,
tokens, the version of the instructions and of Claude Code per agent run; runs of the
checks; what the closed boxes used; troubles outside the agents' work.

Reviewed by hand. Older runs keep nulls: nobody counted then. A downgrade drops the new
numbers and fails while events or runs hold the new words, rather than deleting them.

Revision ID: 0006
Revises: 0005
Created: 2026-12-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STAGES = "stage IN ('intake', 'spec', 'spec-approval', 'tests', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify')"
OLD_TYPES = "type IN ('job.created', 'job.transition', 'agent.finished', 'verdict.recorded')"
NEW_TYPES = "type IN ('job.created', 'job.transition', 'agent.finished', 'verdict.recorded', 'checks.finished', 'trouble.recorded')"
OLD_OUTCOMES = "outcome IN ('success', 'error_max_turns', 'error_max_budget_usd', 'error_during_execution', 'other')"
NEW_OUTCOMES = "outcome IN ('success', 'error_max_turns', 'error_max_budget_usd', 'error_during_execution', 'no_progress', 'time_limit', 'broke_off', 'other')"

COUNTS = (
    "tool_read",
    "tool_grep",
    "tool_glob",
    "tool_edit",
    "tool_write",
    "tool_command",
    "busy_rate_limit",
    "busy_overloaded",
    "busy_server_error",
    "busy_other",
)
TOKENS = ("tokens_input", "tokens_output", "tokens_cache_read", "tokens_cache_write")
PATTERNS = {
    "instructions": "instructions ~ '^[0-9a-f]{12}$'",
    "claude_version": "claude_version ~ '^[0-9]{1,5}([.][0-9]{1,5}){1,3}(-[a-z0-9.]{1,20})?$'",
}


def _check(table: str, column: str, condition: str) -> None:
    name = op.f(f"ck_{table}_{column}")
    op.drop_constraint(name, table, type_="check")
    op.create_check_constraint(name, table, condition)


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
    _check("job_events", "type", NEW_TYPES)
    _check("agent_runs", "outcome", NEW_OUTCOMES)
    for column in COUNTS:
        op.add_column("agent_runs", sa.Column(column, sa.Integer(), nullable=True))
    for column, pattern in PATTERNS.items():
        op.add_column("agent_runs", sa.Column(column, sa.String(), nullable=True))
        op.create_check_constraint(op.f(f"ck_agent_runs_{column}"), "agent_runs", pattern)
    for column in TOKENS:
        op.add_column("agent_runs", sa.Column(column, sa.BigInteger(), nullable=True))
    _detail_table(
        "checks_runs",
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("outcome", sa.String(), nullable=False),
        sa.Column("duration_ms", sa.BigInteger(), nullable=False),
        sa.CheckConstraint(STAGES, name=op.f("ck_checks_runs_stage")),
        sa.CheckConstraint(
            "outcome IN ('passed', 'failed', 'timed_out', 'stopped')",
            name=op.f("ck_checks_runs_outcome"),
        ),
    )
    _detail_table(
        "box_uses",
        sa.Column("install_ms", sa.BigInteger(), nullable=False),
        sa.Column("installed", sa.Boolean(), nullable=False),
        sa.Column("peak_mb", sa.Integer(), nullable=True),
        sa.Column("cpu_ms", sa.BigInteger(), nullable=True),
        sa.Column("out_of_memory", sa.Boolean(), nullable=True),
        sa.CheckConstraint(
            "num_nulls(peak_mb, cpu_ms, out_of_memory) IN (0, 3)", name=op.f("ck_box_uses_whole")
        ),
    )
    _detail_table(
        "troubles",
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("trouble", sa.String(), nullable=False),
        sa.CheckConstraint(STAGES, name=op.f("ck_troubles_stage")),
        sa.CheckConstraint(
            "trouble IN ('docker', 'git', 'code-host', 'browser', 'claude', 'lock')",
            name=op.f("ck_troubles_trouble"),
        ),
    )


def downgrade() -> None:
    _check("agent_runs", "outcome", OLD_OUTCOMES)
    _check("job_events", "type", OLD_TYPES)
    for table in ("troubles", "box_uses", "checks_runs"):
        op.drop_table(table)
    for column in (*TOKENS, *PATTERNS, *COUNTS):
        op.drop_column("agent_runs", column)
