"""The run store: projects, jobs, the event ledger, stage transitions, agent runs and
verdicts (ADR-0045, ADR-0047).

Generated from common_lib.models and reviewed by hand. Metadata only: every text column
is CHECKed against a fixed vocabulary or a narrow pattern.

Revision ID: 0002
Revises: 0001
Created: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "projects",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("team_id", sa.UUID(), nullable=False),
        sa.Column("repository", sa.String(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "repository ~ '^[a-z0-9_-]{1,39}/[a-z0-9._-]{1,100}$'",
            name=op.f("ck_projects_repository"),
        ),
        sa.ForeignKeyConstraint(["team_id"], ["teams.id"], name=op.f("fk_projects_team_id_teams")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_projects")),
        sa.UniqueConstraint("team_id", "repository", name=op.f("uq_projects_team_id_repository")),
    )
    op.create_table(
        "jobs",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("project_id", sa.UUID(), nullable=False),
        sa.Column("reported_by", sa.UUID(), nullable=False),
        sa.Column("issue", sa.BigInteger(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("review_round", sa.Integer(), nullable=False),
        sa.Column("rule_band", sa.String(), nullable=True),
        sa.Column("risk_band", sa.String(), nullable=True),
        sa.Column("pr", sa.BigInteger(), nullable=True),
        sa.Column("estimated_cost_usd", sa.Numeric(precision=14, scale=6), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "risk_band IN ('low', 'medium', 'high')", name=op.f("ck_jobs_risk_band")
        ),
        sa.CheckConstraint(
            "rule_band IN ('low', 'medium', 'high')", name=op.f("ck_jobs_rule_band")
        ),
        sa.CheckConstraint(
            "stage IN ('intake', 'spec', 'spec-approval', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify')",
            name=op.f("ck_jobs_stage"),
        ),
        sa.CheckConstraint(
            "status IN ('active', 'waiting-human', 'needs-human', 'done', 'rejected')",
            name=op.f("ck_jobs_status"),
        ),
        sa.ForeignKeyConstraint(
            ["project_id"], ["projects.id"], name=op.f("fk_jobs_project_id_projects")
        ),
        sa.ForeignKeyConstraint(
            ["reported_by"], ["users.id"], name=op.f("fk_jobs_reported_by_users")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_jobs")),
        sa.UniqueConstraint(
            "project_id", "reported_by", "issue", "created_at", name="uq_jobs_identity"
        ),
    )
    op.create_index(
        "idx_jobs_project_created", "jobs", ["project_id", "created_at", "id"], unique=False
    )
    op.create_index(
        "idx_jobs_project_finished", "jobs", ["project_id", "finished_at"], unique=False
    )
    op.create_table(
        "job_events",
        sa.Column("position", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        sa.Column("team_id", sa.UUID(), nullable=False),
        sa.Column("job_id", sa.UUID(), nullable=False),
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("type", sa.String(), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "received_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "type IN ('job.created', 'job.transition', 'agent.finished', 'verdict.recorded')",
            name=op.f("ck_job_events_type"),
        ),
        sa.ForeignKeyConstraint(["job_id"], ["jobs.id"], name=op.f("fk_job_events_job_id_jobs")),
        sa.ForeignKeyConstraint(
            ["team_id"], ["teams.id"], name=op.f("fk_job_events_team_id_teams")
        ),
        sa.PrimaryKeyConstraint("position", name=op.f("pk_job_events")),
        sa.UniqueConstraint("job_id", "seq", name=op.f("uq_job_events_job_id_seq")),
        sa.UniqueConstraint("job_id", "event_id", name=op.f("uq_job_events_job_id_event_id")),
    )
    op.create_index("idx_job_events_job_at", "job_events", ["job_id", "at"], unique=False)
    op.create_index("idx_job_events_team_at", "job_events", ["team_id", "at"], unique=False)
    op.create_index(
        "idx_job_events_team_position", "job_events", ["team_id", "position"], unique=False
    )
    op.create_table(
        "agent_runs",
        sa.Column("position", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("stage", sa.String(), nullable=False),
        sa.Column("agent", sa.String(), nullable=False),
        sa.Column("model", sa.String(), nullable=False),
        sa.Column("outcome", sa.String(), nullable=False),
        sa.Column("is_error", sa.Boolean(), nullable=False),
        sa.Column("turns", sa.Integer(), nullable=False),
        sa.Column("duration_ms", sa.BigInteger(), nullable=False),
        sa.Column("estimated_cost_usd", sa.Numeric(precision=14, scale=6), nullable=False),
        sa.CheckConstraint(
            "agent IN ('intake', 'spec-writer', 'builder', 'reviewer-code', 'reviewer-tests', 'reviewer-security', 'reviewer-ux', 'refuter', 'risk-assessor')",
            name=op.f("ck_agent_runs_agent"),
        ),
        sa.CheckConstraint(
            "model ~ '^(claude-[a-z0-9.-]{1,56}|fable|opus|sonnet|haiku|other)$'",
            name=op.f("ck_agent_runs_model"),
        ),
        sa.CheckConstraint(
            "outcome IN ('success', 'error_max_turns', 'error_max_budget_usd', 'error_during_execution', 'other')",
            name=op.f("ck_agent_runs_outcome"),
        ),
        sa.CheckConstraint(
            "stage IN ('intake', 'spec', 'spec-approval', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify')",
            name=op.f("ck_agent_runs_stage"),
        ),
        sa.ForeignKeyConstraint(
            ["position"], ["job_events.position"], name=op.f("fk_agent_runs_position_job_events")
        ),
        sa.PrimaryKeyConstraint("position", name=op.f("pk_agent_runs")),
    )
    op.create_table(
        "stage_transitions",
        sa.Column("position", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("actor", sa.String(), nullable=False),
        sa.Column("from_stage", sa.String(), nullable=False),
        sa.Column("from_status", sa.String(), nullable=False),
        sa.Column("to_stage", sa.String(), nullable=False),
        sa.Column("to_status", sa.String(), nullable=False),
        sa.Column("duration_ms", sa.BigInteger(), nullable=False),
        sa.Column("review_round", sa.Integer(), nullable=False),
        sa.Column("band", sa.String(), nullable=True),
        sa.Column("pr", sa.BigInteger(), nullable=True),
        sa.CheckConstraint("actor IN ('spine', 'human')", name=op.f("ck_stage_transitions_actor")),
        sa.CheckConstraint(
            "band IN ('low', 'medium', 'high')", name=op.f("ck_stage_transitions_band")
        ),
        sa.CheckConstraint(
            "from_stage IN ('intake', 'spec', 'spec-approval', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify')",
            name=op.f("ck_stage_transitions_from_stage"),
        ),
        sa.CheckConstraint(
            "from_status IN ('active', 'waiting-human', 'needs-human', 'done', 'rejected')",
            name=op.f("ck_stage_transitions_from_status"),
        ),
        sa.CheckConstraint(
            "name IN ('intake.accepted', 'intake.needs-info', 'intake.rejected', 'spec.written', 'spec.approved', 'spec.changes-requested', 'build.done', 'gate.passed', 'gate.failed', 'review.passed', 'review.changes', 'risk.assessed', 'pr.opened', 'merge.done', 'stage.failed', 'resume', 'cancel')",
            name=op.f("ck_stage_transitions_name"),
        ),
        sa.CheckConstraint(
            "to_stage IN ('intake', 'spec', 'spec-approval', 'build', 'gate', 'review', 'risk', 'pr', 'merge', 'verify')",
            name=op.f("ck_stage_transitions_to_stage"),
        ),
        sa.CheckConstraint(
            "to_status IN ('active', 'waiting-human', 'needs-human', 'done', 'rejected')",
            name=op.f("ck_stage_transitions_to_status"),
        ),
        sa.ForeignKeyConstraint(
            ["position"],
            ["job_events.position"],
            name=op.f("fk_stage_transitions_position_job_events"),
        ),
        sa.PrimaryKeyConstraint("position", name=op.f("pk_stage_transitions")),
    )
    op.create_table(
        "verdicts",
        sa.Column("position", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("lens", sa.String(), nullable=False),
        sa.Column("review_round", sa.Integer(), nullable=False),
        sa.Column("verdict", sa.String(), nullable=False),
        sa.CheckConstraint(
            "lens IN ('code', 'tests', 'security', 'ux')", name=op.f("ck_verdicts_lens")
        ),
        sa.CheckConstraint("verdict IN ('pass', 'changes')", name=op.f("ck_verdicts_verdict")),
        sa.ForeignKeyConstraint(
            ["position"], ["job_events.position"], name=op.f("fk_verdicts_position_job_events")
        ),
        sa.PrimaryKeyConstraint("position", name=op.f("pk_verdicts")),
    )


def downgrade() -> None:
    op.drop_table("verdicts")
    op.drop_table("stage_transitions")
    op.drop_table("agent_runs")
    op.drop_index("idx_job_events_team_position", table_name="job_events")
    op.drop_index("idx_job_events_team_at", table_name="job_events")
    op.drop_index("idx_job_events_job_at", table_name="job_events")
    op.drop_table("job_events")
    op.drop_index("idx_jobs_project_finished", table_name="jobs")
    op.drop_index("idx_jobs_project_created", table_name="jobs")
    op.drop_table("jobs")
    op.drop_table("projects")
