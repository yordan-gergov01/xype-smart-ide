"""The factory's vocabulary and events as the hub sees them (ADR-0045, ADR-0047).

Metadata only: ids, stages, verdicts, bands, times and estimated cost. The spine owns the
state machine; the hub records what it reports and never re-runs or corrects it. The
vocabularies mirror `packages/factory-spine` and `packages/factory-pack`; a unit test
compares them.
"""

import uuid
from dataclasses import dataclass, replace
from datetime import datetime
from decimal import Decimal
from enum import StrEnum

# The two open texts, kept narrow: GitHub's `owner/name` in lowercase, and a Claude model's
# id or alias (anything else is sent as `other`). A pattern cannot tell `owner/name` from
# `folder/file`, so the sender takes the name from the git remote only (docs/privacy.md).
REPOSITORY_PATTERN = "^[a-z0-9_-]{1,39}/[a-z0-9._-]{1,100}$"
MODEL_PATTERN = "^(claude-[a-z0-9.-]{1,56}|fable|opus|sonnet|haiku|other)$"


class Stage(StrEnum):
    INTAKE = "intake"
    SPEC = "spec"
    SPEC_APPROVAL = "spec-approval"
    TESTS = "tests"
    BUILD = "build"
    GATE = "gate"
    REVIEW = "review"
    RISK = "risk"
    PR = "pr"
    MERGE = "merge"
    VERIFY = "verify"


class Status(StrEnum):
    ACTIVE = "active"
    WAITING_HUMAN = "waiting-human"
    NEEDS_HUMAN = "needs-human"
    DONE = "done"
    REJECTED = "rejected"


OPEN_STATUSES = (Status.ACTIVE, Status.WAITING_HUMAN, Status.NEEDS_HUMAN)
# The job waits for a person, not for the factory.
HUMAN_STATUSES = (Status.WAITING_HUMAN, Status.NEEDS_HUMAN)


class RiskBand(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class Actor(StrEnum):
    SPINE = "spine"
    HUMAN = "human"


class TransitionName(StrEnum):
    """What moved the job: the spine's `EventType`."""

    INTAKE_ACCEPTED = "intake.accepted"
    INTAKE_NEEDS_INFO = "intake.needs-info"
    INTAKE_REJECTED = "intake.rejected"
    SPEC_WRITTEN = "spec.written"
    SPEC_APPROVED = "spec.approved"
    SPEC_CHANGES_REQUESTED = "spec.changes-requested"
    TESTS_WRITTEN = "tests.written"
    BUILD_DONE = "build.done"
    BUILD_DISPUTED = "build.disputed"
    GATE_PASSED = "gate.passed"
    GATE_FAILED = "gate.failed"
    REVIEW_PASSED = "review.passed"
    REVIEW_CHANGES = "review.changes"
    REVIEW_TESTS_WEAK = "review.tests-weak"
    RISK_ASSESSED = "risk.assessed"
    PR_OPENED = "pr.opened"
    MERGE_DONE = "merge.done"
    VERIFY_PASSED = "verify.passed"
    VERIFY_FAILED = "verify.failed"
    VERIFY_SKIPPED = "verify.skipped"
    VERIFY_WAIVED = "verify.waived"
    STAGE_FAILED = "stage.failed"
    LIMIT_REACHED = "limit.reached"
    LIMIT_RAISED = "limit.raised"
    CHECKS_AGAIN = "checks.again"
    RESUME = "resume"
    CANCEL = "cancel"


# The transitions that carry a risk band.
BAND_TRANSITIONS = (TransitionName.GATE_PASSED, TransitionName.RISK_ASSESSED)


class AgentName(StrEnum):
    INTAKE = "intake"
    SPEC_WRITER = "spec-writer"
    TEST_WRITER = "test-writer"
    BUILDER = "builder"
    REVIEWER_CODE = "reviewer-code"
    REVIEWER_TESTS = "reviewer-tests"
    REVIEWER_SECURITY = "reviewer-security"
    REVIEWER_UX = "reviewer-ux"
    REFUTER = "refuter"
    RISK_ASSESSOR = "risk-assessor"
    VERIFIER = "verifier"


class RunOutcome(StrEnum):
    """How an agent run ended: the runner's `subtype`; an unknown one is sent as `other`."""

    SUCCESS = "success"
    MAX_TURNS = "error_max_turns"
    MAX_BUDGET = "error_max_budget_usd"
    DURING_EXECUTION = "error_during_execution"
    OTHER = "other"


class Lens(StrEnum):
    CODE = "code"
    TESTS = "tests"
    SECURITY = "security"
    UX = "ux"


class Verdict(StrEnum):
    PASS = "pass"  # noqa: S105 - a review verdict, not a credential
    CHANGES = "changes"


class EventType(StrEnum):
    JOB_CREATED = "job.created"
    JOB_TRANSITION = "job.transition"
    AGENT_FINISHED = "agent.finished"
    VERDICT_RECORDED = "verdict.recorded"


@dataclass(frozen=True, slots=True)
class JobRef:
    """One job as its spine knows it. `issue-<n>` alone is local to a machine; with the
    creation time (and the reporting user, added by the store) it is unique."""

    repository: str  # GitHub `owner/name`, lowercase
    issue: int
    created_at: datetime


@dataclass(frozen=True, slots=True)
class JobCreated:
    event_id: uuid.UUID
    job: JobRef
    at: datetime


@dataclass(frozen=True, slots=True)
class StageTransition:
    event_id: uuid.UUID
    job: JobRef
    at: datetime
    # Position in the job's history, from 1: it orders transitions, `at` does not.
    seq: int
    name: TransitionName
    actor: Actor
    from_stage: Stage
    from_status: Status
    # When the job entered the state it leaves now.
    since: datetime
    to_stage: Stage
    to_status: Status
    review_round: int
    band: RiskBand | None = None
    pr: int | None = None

    @property
    def duration_ms(self) -> int:
        """Time in the state it leaves; zero when the machine's clock was set back."""
        return max(0, round((self.at - self.since).total_seconds() * 1000))


@dataclass(frozen=True, slots=True)
class AgentRun:
    event_id: uuid.UUID
    job: JobRef
    at: datetime
    stage: Stage
    agent: AgentName
    model: str
    outcome: RunOutcome
    is_error: bool
    turns: int
    duration_ms: int
    estimated_cost_usd: Decimal


@dataclass(frozen=True, slots=True)
class ReviewVerdict:
    event_id: uuid.UUID
    job: JobRef
    at: datetime
    lens: Lens
    review_round: int
    verdict: Verdict


type FactoryEvent = JobCreated | StageTransition | AgentRun | ReviewVerdict


def event_type(event: FactoryEvent) -> EventType:
    match event:
        case JobCreated():
            return EventType.JOB_CREATED
        case StageTransition():
            return EventType.JOB_TRANSITION
        case AgentRun():
            return EventType.AGENT_FINISHED
        case ReviewVerdict():
            return EventType.VERDICT_RECORDED


def event_seq(event: FactoryEvent) -> int | None:
    """Its place in the job's history; None for events outside it."""
    match event:
        case JobCreated():
            return 0
        case StageTransition():
            return event.seq
        case _:
            return None


def higher_band(a: RiskBand | None, b: RiskBand | None) -> RiskBand | None:
    order = [None, *RiskBand]
    return max(a, b, key=order.index)


@dataclass(frozen=True, slots=True)
class JobState:
    """Where a job stands, folded from its events in any order of arrival."""

    seq: int
    stage: Stage
    status: Status
    review_round: int
    rule_band: RiskBand | None
    risk_band: RiskBand | None
    pr: int | None
    estimated_cost_usd: Decimal
    updated_at: datetime
    finished_at: datetime | None

    @classmethod
    def new(cls, created_at: datetime) -> "JobState":
        return cls(
            seq=0,
            stage=Stage.INTAKE,
            status=Status.ACTIVE,
            review_round=0,
            rule_band=None,
            risk_band=None,
            pr=None,
            estimated_cost_usd=Decimal(0),
            updated_at=created_at,
            finished_at=None,
        )

    def after(self, event: FactoryEvent) -> "JobState":
        """The transition with the highest `seq` decides the stage and status. Bands only
        rise, and cost only adds up, so those take every event, however late."""
        match event:
            case AgentRun():
                cost = self.estimated_cost_usd + event.estimated_cost_usd
                return replace(self, estimated_cost_usd=cost)
            case StageTransition():
                return self._merged(event)._moved(event)
            case _:
                return self

    def _merged(self, event: StageTransition) -> "JobState":
        ruled = event.band if event.name is TransitionName.GATE_PASSED else None
        assessed = event.band if event.name is TransitionName.RISK_ASSESSED else None
        rule_band = higher_band(self.rule_band, ruled)
        risk_band = higher_band(self.risk_band, assessed)
        if risk_band is not None:
            # As in the spine: a job sent back from its pull request keeps its final band,
            # which rises with the rule band at the next gate.
            risk_band = higher_band(risk_band, rule_band)
        return replace(
            self,
            rule_band=rule_band,
            risk_band=risk_band,
            # Numbers only grow, so the highest is the newest pull request.
            pr=max(event.pr or 0, self.pr or 0) or None,
        )

    def _moved(self, event: StageTransition) -> "JobState":
        if event.seq <= self.seq:
            return self
        return replace(
            self,
            seq=event.seq,
            stage=event.to_stage,
            status=event.to_status,
            review_round=event.review_round,
            updated_at=event.at,
            finished_at=None if event.to_status in OPEN_STATUSES else event.at,
        )
