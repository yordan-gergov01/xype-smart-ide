"""What the evaluation says about jobs, agents, checks and reviews (ADR-0064).

Every number about jobs is a `Measure`: for one job yes, no, or not known. A share counts the
yeses of the known ones, and the same measure lists the jobs behind it. There is no total
score. docs/interfaces.md defines each number.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from enum import StrEnum

from common_lib.factory import (
    AgentName,
    BusyCalls,
    Lens,
    RunOutcome,
    Stage,
    Tokens,
    ToolCalls,
    TransitionName,
)

# How a stage is left when it went right the first time, as the spine's `scores` counts it.
FIRST_TIME = {
    Stage.SPEC_APPROVAL: TransitionName.SPEC_APPROVED,
    Stage.GATE: TransitionName.GATE_PASSED,
    Stage.REVIEW: TransitionName.REVIEW_PASSED,
}
# What a person decides about a job that did not go on by itself.
HELPED = (
    TransitionName.RESUME,
    TransitionName.SPEC_CHANGES_REQUESTED,
    TransitionName.LIMIT_RAISED,
    TransitionName.CHECKS_AGAIN,
)
USED_UP = (RunOutcome.MAX_TURNS, RunOutcome.MAX_BUDGET)


class Measure(StrEnum):
    # How the job went.
    SPEC_FIRST = "spec_first"
    CHECKS_FIRST = "checks_first"
    REVIEW_FIRST = "review_first"
    REBUILT = "rebuilt"
    STOPPED = "stopped"
    UNTOUCHED = "untouched"
    ESCAPED = "escaped"
    # Signs of where a poor result may come from.
    RUN_FAILED = "run_failed"
    NO_PROGRESS = "no_progress"
    USED_UP = "used_up"
    ANSWER_REFUSED = "answer_refused"
    NEEDS_INFO = "needs_info"
    SPEC_RETURNED = "spec_returned"
    TESTS_DISPUTED = "tests_disputed"
    TESTS_WEAK = "tests_weak"
    TROUBLE = "trouble"
    INSTALL_FAILED = "install_failed"
    OUT_OF_MEMORY = "out_of_memory"
    JOB_LIMIT = "job_limit"
    CHECKS_FAILED = "checks_failed"
    FINDINGS_REFUTED = "findings_refuted"


class Ending(StrEnum):
    MERGED = "merged"
    REJECTED = "rejected"


@dataclass(frozen=True, slots=True)
class EvaluationFilter:
    """Which ended jobs. `agent`, `model` and `stage` ask for a job with one run that fits
    all of them, and narrow the numbers about runs to such runs."""

    repository: str | None = None
    ending: Ending | None = None
    agent: AgentName | None = None
    model: str | None = None
    stage: Stage | None = None


@dataclass(frozen=True, slots=True)
class Behind:
    """The jobs behind a number: `hit` for those it counts, not `hit` for the others."""

    measure: Measure
    hit: bool


@dataclass(frozen=True, slots=True)
class Share:
    hits: int
    of: int


@dataclass(frozen=True, slots=True)
class MergedWork:
    """Medians over the merged jobs with a recorded run."""

    jobs: int
    turns: float
    agent_seconds: float
    estimated_cost_usd: float


@dataclass(frozen=True, slots=True)
class JobResults:
    merged: int
    rejected: int
    shares: Mapping[Measure, Share]
    # Builds after the first of a job.
    extra_builds: int
    merged_work: MergedWork | None
    # None when no rejected job has a recorded run.
    rejected_cost_usd: Decimal | None


@dataclass(frozen=True, slots=True)
class ChecksCount:
    passed: int = 0
    failed: int = 0
    timed_out: int = 0
    stopped: int = 0


@dataclass(frozen=True, slots=True)
class RunUse:
    """What runs used, each over the runs that told it; None when none did."""

    counted: int = 0
    tools: ToolCalls | None = None
    busy: BusyCalls | None = None
    tokens_told: int = 0
    tokens: Tokens | None = None
    boxes_told: int = 0
    # The most memory of one box, and the processor time of all.
    peak_mb: int | None = None
    cpu_seconds: float | None = None


@dataclass(frozen=True, slots=True)
class AgentWork:
    agent: AgentName
    runs: int
    failed: int
    # Ended by the turns or the money the run was given.
    used_up: int
    # Stopped for repeating itself, of the runs whose spine could tell.
    no_progress: Share
    # Documents of the right form, of those checked.
    accepted: Share
    median_turns: float
    median_seconds: float
    estimated_cost_usd: Decimal
    use: RunUse


@dataclass(frozen=True, slots=True)
class AgentVersion:
    """One agent with one model and one text of instructions."""

    agent: AgentName
    model: str
    # None from a spine that did not tell.
    instructions: str | None
    first: date
    last: date
    runs: int
    failed: int
    median_turns: float
    median_seconds: float
    median_cost_usd: float


@dataclass(frozen=True, slots=True)
class Findings:
    # Reviews whose findings were settled.
    reviews: int
    blockers: int
    majors: int
    minors: int
    # Of the blockers and majors, by the refuter: an agent's judgement, not a fact.
    refuted: int


@dataclass(frozen=True, slots=True)
class LensWork:
    lens: Lens
    # Reviews that asked for changes, before the refuter.
    changes: Share
    # None when nobody reported any review's findings.
    findings: Findings | None


@dataclass(frozen=True, slots=True)
class Choices:
    """What the unfiltered jobs of the window can be filtered by."""

    repositories: Sequence[str]
    models: Sequence[str]


@dataclass(frozen=True, slots=True)
class Evaluation:
    jobs: JobResults
    # The same number of days before the window.
    before: JobResults
    # By the Monday (UTC) of the week in which the jobs ended; weeks without any are absent.
    weeks: Mapping[date, JobResults]
    checks: ChecksCount
    agents: Sequence[AgentWork]
    versions: Sequence[AgentVersion]
    lenses: Sequence[LensWork]
    choices: Choices
