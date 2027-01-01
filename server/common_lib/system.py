"""What the system report says: how the machinery around the agents did in a window
(ADR-0064). It counts what happened in the days asked for, in open jobs too, unlike the
evaluation, which counts jobs that ended. docs/interfaces.md defines each number."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum

from common_lib.factory import BusyCalls, Stage, Status
from common_lib.runs import Spread


class SystemSign(StrEnum):
    """Something that went wrong around the agents. They overlap: a run that is out of time
    can also be the end of its job's limits."""

    # `Trouble`, word for word.
    DOCKER = "docker"
    GIT = "git"
    CODE_HOST = "code-host"
    BROWSER = "browser"
    CLAUDE = "claude"
    LOCK = "lock"
    TRACKER = "tracker"
    INSTALL_FAILED = "install_failed"
    OUT_OF_MEMORY = "out_of_memory"
    JOB_LIMIT = "job_limit"
    MAX_TURNS = "max_turns"
    MAX_BUDGET = "max_budget"
    TIME_LIMIT = "time_limit"
    RATE_LIMIT = "rate_limit"
    OVERLOADED = "overloaded"
    SERVER_ERROR = "server_error"
    OTHER_REFUSAL = "other_refusal"


@dataclass(frozen=True, slots=True)
class SignCount:
    # How often, and in how many jobs.
    times: int
    jobs: int
    # Runs, or boxes, that could tell; None where nothing says how many times it went well.
    of: int | None


@dataclass(frozen=True, slots=True)
class StageLoad:
    """Seconds per job in the stage, from the times it was left in the window."""

    stage: Stage
    jobs: int
    active: Spread
    waiting: Spread


@dataclass(frozen=True, slots=True)
class Queued:
    """Open jobs as they stand now, whatever the window."""

    stage: Stage
    status: Status
    jobs: int
    oldest: datetime


@dataclass(frozen=True, slots=True)
class SystemReport:
    stages: Sequence[StageLoad]
    queue: Sequence[Queued]
    signs: Mapping[SystemSign, SignCount]
    # Requests Claude Code repeated, by reason; None when no run told.
    repeated: BusyCalls | None
    median_install_seconds: float | None
    # The team's projects, to filter by.
    repositories: Sequence[str]
