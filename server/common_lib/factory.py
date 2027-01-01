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
# A GitHub issue's number, or a Jira ticket's key: an id, never its title or its site.
JIRA_KEY_PATTERN = "^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$"
ISSUE_PATTERN = "^([1-9][0-9]{0,9}|[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9})$"
# A digest of an agent's instructions, and the version of Claude Code.
INSTRUCTIONS_PATTERN = "^[0-9a-f]{12}$"
VERSION_PATTERN = "^[0-9]{1,5}([.][0-9]{1,5}){1,3}(-[a-z0-9.]{1,20})?$"


type IssueRef = int | str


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
    """How an agent run ended: the runner's `subtype`, or why it has none; an unknown one is
    sent as `other`."""

    SUCCESS = "success"
    MAX_TURNS = "error_max_turns"
    MAX_BUDGET = "error_max_budget_usd"
    DURING_EXECUTION = "error_during_execution"
    NO_PROGRESS = "no_progress"
    TIME_LIMIT = "time_limit"
    BROKE_OFF = "broke_off"
    OTHER = "other"


class ChecksOutcome(StrEnum):
    PASSED = "passed"
    FAILED = "failed"
    TIMED_OUT = "timed_out"
    STOPPED = "stopped"


class Trouble(StrEnum):
    """What outside the agents' work failed, or had to be mended."""

    DOCKER = "docker"
    GIT = "git"
    CODE_HOST = "code-host"
    BROWSER = "browser"
    CLAUDE = "claude"
    LOCK = "lock"
    TRACKER = "tracker"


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
    CHECKS_FINISHED = "checks.finished"
    TROUBLE_RECORDED = "trouble.recorded"
    FINDINGS_SETTLED = "findings.settled"
    ANSWER_CHECKED = "answer.checked"


@dataclass(frozen=True, slots=True)
class JobRef:
    """One job as its spine knows it. Its id alone is local to a machine; with the
    creation time (and the reporting user, added by the store) it is unique."""

    repository: str  # GitHub `owner/name`, lowercase
    issue: IssueRef  # a number on GitHub, a key like `ABC-12` in Jira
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
class ToolCalls:
    """Calls by tool; `command` is the closed box's."""

    read: int
    grep: int
    glob: int
    edit: int
    write: int
    command: int


@dataclass(frozen=True, slots=True)
class BusyCalls:
    """Requests Claude Code had to make again, by why the service did not answer."""

    rate_limit: int
    overloaded: int
    server_error: int
    other: int


@dataclass(frozen=True, slots=True)
class Tokens:
    input: int
    output: int
    cache_read: int
    cache_write: int


@dataclass(frozen=True, slots=True)
class BoxUse:
    """The closed box of a run. The last three are known together or not at all."""

    install_ms: int
    installed: bool
    peak_mb: int | None = None
    cpu_ms: int | None = None
    out_of_memory: bool | None = None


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
    # None in what a spine from before 2026-12-30 sent, and where it could not be told.
    tools: ToolCalls | None = None
    busy: BusyCalls | None = None
    instructions: str | None = None
    claude_version: str | None = None
    tokens: Tokens | None = None
    box: BoxUse | None = None


@dataclass(frozen=True, slots=True)
class ChecksRun:
    event_id: uuid.UUID
    job: JobRef
    at: datetime
    stage: Stage
    outcome: ChecksOutcome
    duration_ms: int
    box: BoxUse | None = None


@dataclass(frozen=True, slots=True)
class TroubleRecorded:
    event_id: uuid.UUID
    job: JobRef
    at: datetime
    stage: Stage
    trouble: Trouble


@dataclass(frozen=True, slots=True)
class ReviewVerdict:
    event_id: uuid.UUID
    job: JobRef
    at: datetime
    lens: Lens
    review_round: int
    verdict: Verdict


@dataclass(frozen=True, slots=True)
class FindingsSettled:
    """What became of one lens's findings in one round, after the refuter."""

    event_id: uuid.UUID
    job: JobRef
    at: datetime
    lens: Lens
    review_round: int
    blockers: int
    majors: int
    minors: int
    # Of the blockers and majors; the refuter is an agent too.
    refuted: int


@dataclass(frozen=True, slots=True)
class AnswerChecked:
    """Whether the form of an agent's document was right."""

    event_id: uuid.UUID
    job: JobRef
    at: datetime
    stage: Stage
    agent: AgentName
    accepted: bool


type FactoryEvent = (
    JobCreated
    | StageTransition
    | AgentRun
    | ReviewVerdict
    | ChecksRun
    | TroubleRecorded
    | FindingsSettled
    | AnswerChecked
)


_TYPES: dict[type, EventType] = {
    JobCreated: EventType.JOB_CREATED,
    StageTransition: EventType.JOB_TRANSITION,
    AgentRun: EventType.AGENT_FINISHED,
    ReviewVerdict: EventType.VERDICT_RECORDED,
    ChecksRun: EventType.CHECKS_FINISHED,
    TroubleRecorded: EventType.TROUBLE_RECORDED,
    FindingsSettled: EventType.FINDINGS_SETTLED,
    AnswerChecked: EventType.ANSWER_CHECKED,
}


def event_type(event: FactoryEvent) -> EventType:
    return _TYPES[type(event)]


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
