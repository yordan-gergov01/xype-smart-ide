"""What the evaluation report says about agents, checks and reviews (ADR-0064).

Counts and medians of what was recorded, over the jobs that ended in a window. A share
always comes with what it is a share of. There is no total score.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal

from common_lib.factory import AgentName, Lens, RunOutcome, Stage, TransitionName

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


@dataclass(frozen=True, slots=True)
class Share:
    hits: int
    of: int


@dataclass(frozen=True, slots=True)
class JobResults:
    merged: int
    rejected: int
    # Of the jobs that left the stage, those that first left it the right way.
    first_time: dict[Stage, Share]
    # Of the merged jobs: no word from a person but the approval and the merge.
    untouched: Share
    # Jobs that stopped until a person stepped in.
    stopped: Share
    # Of the jobs with a build, those with more than one; and how many more.
    rebuilt: Share
    extra_builds: int
    # Of the merged jobs whose deployed change was checked, those that failed it.
    escaped: Share


@dataclass(frozen=True, slots=True)
class MergedWork:
    """Medians over the merged jobs with a recorded run."""

    jobs: int
    turns: float
    agent_seconds: float
    estimated_cost_usd: float


@dataclass(frozen=True, slots=True)
class ChecksCount:
    passed: int = 0
    failed: int = 0
    timed_out: int = 0
    stopped: int = 0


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
class Evaluation:
    jobs: JobResults
    merged_work: MergedWork | None
    # None when no rejected job has a recorded run.
    rejected_cost_usd: Decimal | None
    checks: ChecksCount
    agents: Sequence[AgentWork]
    lenses: Sequence[LensWork]
