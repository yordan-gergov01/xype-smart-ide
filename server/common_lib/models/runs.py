"""The run store: projects, jobs and their events (ADR-0045, ADR-0047).

Metadata only. Fixed vocabularies are CHECKed; the few open texts (a repository's name, a
model's name) are CHECKed against a narrow pattern. Links to issues and pull requests are
derived from the repository and the number, never stored.
"""

import uuid
from collections.abc import Iterable
from datetime import datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Identity,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from common_lib.factory import (
    INSTRUCTIONS_PATTERN,
    ISSUE_PATTERN,
    MODEL_PATTERN,
    REPOSITORY_PATTERN,
    VERSION_PATTERN,
    Actor,
    AgentName,
    ChecksOutcome,
    EventType,
    Lens,
    RiskBand,
    RunOutcome,
    Stage,
    Status,
    TransitionName,
    Trouble,
    Verdict,
)
from common_lib.models.base import Base, created_at, uuid_pk

# Room for a year of the largest runs; an estimate needs no more than millionths.
COST = Numeric(14, 6)


def one_of(column: str, values: Iterable[StrEnum]) -> CheckConstraint:
    """A CHECK that lets only a vocabulary's words into a text column."""
    words = ", ".join(f"'{value}'" for value in values)
    return CheckConstraint(f"{column} IN ({words})", name=column)


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("team_id", "repository"),
        CheckConstraint(f"repository ~ '{REPOSITORY_PATTERN}'", name="repository"),
    )

    id: Mapped[uuid_pk]
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id"))
    # GitHub `owner/name`, lowercase.
    repository: Mapped[str]
    created_at: Mapped[created_at]


class Job(Base):
    """One job and where it stands: its `JobState`, kept up to date by the store."""

    __tablename__ = "jobs"
    __table_args__ = (
        # Another user's events can never reach this job: they get a job of their own.
        UniqueConstraint(
            "project_id", "reported_by", "issue", "created_at", name="uq_jobs_identity"
        ),
        CheckConstraint(f"issue ~ '{ISSUE_PATTERN}'", name="issue"),
        one_of("stage", Stage),
        one_of("status", Status),
        one_of("rule_band", RiskBand),
        one_of("risk_band", RiskBand),
        Index("idx_jobs_project_created", "project_id", "created_at", "id"),
        Index("idx_jobs_project_finished", "project_id", "finished_at"),
    )

    id: Mapped[uuid_pk]
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"))
    reported_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    # A GitHub number or a Jira key; `issue_of` in the store tells them apart.
    issue: Mapped[str]
    # The spine's `createdAt`, part of the job's identity; not when the row was written.
    created_at: Mapped[datetime]
    seq: Mapped[int]
    stage: Mapped[str]
    status: Mapped[str]
    review_round: Mapped[int]
    rule_band: Mapped[str | None]
    risk_band: Mapped[str | None]
    pr: Mapped[int | None] = mapped_column(BigInteger)
    estimated_cost_usd: Mapped[Decimal] = mapped_column(COST)
    updated_at: Mapped[datetime]
    finished_at: Mapped[datetime | None]


class JobEvent(Base):
    """The ledger: one row per accepted event. It makes ingestion idempotent and gives the
    live stream its cursor. `position` grows in commit order within a team, because the
    store locks the team's row before it writes."""

    __tablename__ = "job_events"
    __table_args__ = (
        # Per job, not per team: a teammate must not be able to use up an event's id.
        UniqueConstraint("job_id", "event_id"),
        UniqueConstraint("job_id", "seq"),
        one_of("type", EventType),
        Index("idx_job_events_team_position", "team_id", "position"),
        Index("idx_job_events_job_at", "job_id", "at"),
        Index("idx_job_events_team_at", "team_id", "at"),
    )

    position: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id"))
    job_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("jobs.id"))
    event_id: Mapped[uuid.UUID]
    type: Mapped[str] = mapped_column(String)
    # Place in the job's history: 0 created, then its transitions; null for other events.
    seq: Mapped[int | None]
    at: Mapped[datetime]
    received_at: Mapped[datetime] = mapped_column(server_default=text("now()"))


def _ledger_pk() -> Mapped[int]:
    return mapped_column(
        BigInteger, ForeignKey("job_events.position"), primary_key=True, autoincrement=False
    )


class StageTransition(Base):
    __tablename__ = "stage_transitions"
    __table_args__ = (
        one_of("name", TransitionName),
        one_of("actor", Actor),
        one_of("from_stage", Stage),
        one_of("from_status", Status),
        one_of("to_stage", Stage),
        one_of("to_status", Status),
        one_of("band", RiskBand),
    )

    position: Mapped[int] = _ledger_pk()
    name: Mapped[str]
    actor: Mapped[str]
    from_stage: Mapped[str]
    from_status: Mapped[str]
    to_stage: Mapped[str]
    to_status: Mapped[str]
    # Time in the state the job left.
    duration_ms: Mapped[int] = mapped_column(BigInteger)
    review_round: Mapped[int]
    band: Mapped[str | None]
    pr: Mapped[int | None] = mapped_column(BigInteger)


class AgentRun(Base):
    __tablename__ = "agent_runs"
    __table_args__ = (
        one_of("stage", Stage),
        one_of("agent", AgentName),
        one_of("outcome", RunOutcome),
        CheckConstraint(f"model ~ '{MODEL_PATTERN}'", name="model"),
        CheckConstraint(f"instructions ~ '{INSTRUCTIONS_PATTERN}'", name="instructions"),
        CheckConstraint(f"claude_version ~ '{VERSION_PATTERN}'", name="claude_version"),
    )

    position: Mapped[int] = _ledger_pk()
    stage: Mapped[str]
    agent: Mapped[str]
    model: Mapped[str]
    outcome: Mapped[str]
    is_error: Mapped[bool]
    turns: Mapped[int]
    duration_ms: Mapped[int] = mapped_column(BigInteger)
    estimated_cost_usd: Mapped[Decimal] = mapped_column(COST)
    # Null where the spine did not say; a count that is known to be nothing is a 0.
    tool_read: Mapped[int | None]
    tool_grep: Mapped[int | None]
    tool_glob: Mapped[int | None]
    tool_edit: Mapped[int | None]
    tool_write: Mapped[int | None]
    tool_command: Mapped[int | None]
    busy_rate_limit: Mapped[int | None]
    busy_overloaded: Mapped[int | None]
    busy_server_error: Mapped[int | None]
    busy_other: Mapped[int | None]
    instructions: Mapped[str | None]
    claude_version: Mapped[str | None]
    tokens_input: Mapped[int | None] = mapped_column(BigInteger)
    tokens_output: Mapped[int | None] = mapped_column(BigInteger)
    tokens_cache_read: Mapped[int | None] = mapped_column(BigInteger)
    tokens_cache_write: Mapped[int | None] = mapped_column(BigInteger)


class ChecksRun(Base):
    __tablename__ = "checks_runs"
    __table_args__ = (one_of("stage", Stage), one_of("outcome", ChecksOutcome))

    position: Mapped[int] = _ledger_pk()
    stage: Mapped[str]
    outcome: Mapped[str]
    duration_ms: Mapped[int] = mapped_column(BigInteger)


class BoxUse(Base):
    """What the closed box of an agent run or of a run of the checks used."""

    __tablename__ = "box_uses"
    __table_args__ = (
        CheckConstraint("num_nulls(peak_mb, cpu_ms, out_of_memory) IN (0, 3)", name="whole"),
    )

    position: Mapped[int] = _ledger_pk()
    install_ms: Mapped[int] = mapped_column(BigInteger)
    installed: Mapped[bool]
    peak_mb: Mapped[int | None]
    cpu_ms: Mapped[int | None] = mapped_column(BigInteger)
    out_of_memory: Mapped[bool | None]


class TroubleRecorded(Base):
    __tablename__ = "troubles"
    __table_args__ = (one_of("stage", Stage), one_of("trouble", Trouble))

    position: Mapped[int] = _ledger_pk()
    stage: Mapped[str]
    trouble: Mapped[str]


class FindingsSettled(Base):
    __tablename__ = "settled_findings"
    __table_args__ = (
        one_of("lens", Lens),
        CheckConstraint("refuted <= blockers + majors", name="refuted"),
        CheckConstraint("least(blockers, majors, minors, refuted) >= 0", name="counts"),
    )

    position: Mapped[int] = _ledger_pk()
    lens: Mapped[str]
    review_round: Mapped[int]
    blockers: Mapped[int]
    majors: Mapped[int]
    minors: Mapped[int]
    refuted: Mapped[int]


class AnswerChecked(Base):
    __tablename__ = "checked_answers"
    __table_args__ = (one_of("stage", Stage), one_of("agent", AgentName))

    position: Mapped[int] = _ledger_pk()
    stage: Mapped[str]
    agent: Mapped[str]
    accepted: Mapped[bool]


class ReviewVerdict(Base):
    __tablename__ = "verdicts"
    __table_args__ = (one_of("lens", Lens), one_of("verdict", Verdict))

    position: Mapped[int] = _ledger_pk()
    lens: Mapped[str]
    review_round: Mapped[int]
    verdict: Mapped[str]
