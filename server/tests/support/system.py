"""The system report in memory: what the SQL adapter must also answer."""

from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import fields

from common_lib.factory import (
    HUMAN_STATUSES,
    OPEN_STATUSES,
    AgentRun,
    BoxUse,
    BusyCalls,
    ChecksRun,
    FactoryEvent,
    RunOutcome,
    Stage,
    StageTransition,
    Status,
    TransitionName,
    Trouble,
    TroubleRecorded,
)
from common_lib.runs import JobCard, Spread, Window
from common_lib.system import Queued, SignCount, StageLoad, SystemReport, SystemSign
from support.evaluation import day_of, median, percentile

type _Sign = Callable[[FactoryEvent], bool | None]


def _trouble(trouble: Trouble) -> _Sign:
    return lambda e: (e.trouble is trouble or None) if isinstance(e, TroubleRecorded) else None


def _box(event: FactoryEvent) -> BoxUse | None:
    return event.box if isinstance(event, AgentRun | ChecksRun) else None


def _ended(outcome: RunOutcome, *, told: bool = False) -> _Sign:
    def sign(event: FactoryEvent) -> bool | None:
        if not isinstance(event, AgentRun) or (told and event.tools is None):
            return None
        return event.outcome is outcome

    return sign


def _busy(reason: str) -> _Sign:
    return lambda e: getattr(e.busy, reason) > 0 if isinstance(e, AgentRun) and e.busy else None


def _limit(event: FactoryEvent) -> bool | None:
    return (
        isinstance(event, StageTransition) and event.name is TransitionName.LIMIT_REACHED
    ) or None


# True where the sign shows, False where it could have shown.
SIGNS: Mapping[SystemSign, _Sign] = {
    **{SystemSign(trouble.value): _trouble(trouble) for trouble in Trouble},
    SystemSign.INSTALL_FAILED: lambda e: None if (box := _box(e)) is None else not box.installed,
    SystemSign.OUT_OF_MEMORY: lambda e: None if (box := _box(e)) is None else box.out_of_memory,
    SystemSign.JOB_LIMIT: _limit,
    SystemSign.MAX_TURNS: _ended(RunOutcome.MAX_TURNS),
    SystemSign.MAX_BUDGET: _ended(RunOutcome.MAX_BUDGET),
    SystemSign.TIME_LIMIT: _ended(RunOutcome.TIME_LIMIT, told=True),
    SystemSign.RATE_LIMIT: _busy("rate_limit"),
    SystemSign.OVERLOADED: _busy("overloaded"),
    SystemSign.SERVER_ERROR: _busy("server_error"),
    SystemSign.OTHER_REFUSAL: _busy("other"),
}
# Only the bad ones are recorded of these.
_NO_WHOLE = {*(SystemSign(trouble.value) for trouble in Trouble), SystemSign.JOB_LIMIT}

type Jobs = Sequence[tuple[JobCard, Sequence[FactoryEvent]]]


def happened(jobs: Jobs, window: Window, repository: str | None) -> Jobs:
    return [
        (card, [e for e in events if window.first <= day_of(e.at) <= window.last])
        for card, events in jobs
        if repository in (None, card.repository)
    ]


def shows(events: Iterable[FactoryEvent], sign: SystemSign) -> bool:
    return any(SIGNS[sign](event) for event in events)


def _count(jobs: Jobs, sign: SystemSign) -> SignCount:
    seen = [SIGNS[sign](event) for _, events in jobs for event in events]
    return SignCount(
        times=sum(shown is True for shown in seen),
        jobs=sum(shows(events, sign) for _, events in jobs),
        of=None if sign in _NO_WHOLE else sum(shown is not None for shown in seen),
    )


def _stages(jobs: Jobs) -> list[StageLoad]:
    times: dict[Stage, list[tuple[float, float]]] = defaultdict(list)
    for _, events in jobs:
        own: dict[Stage, list[float]] = defaultdict(lambda: [0.0, 0.0])
        for step in events:
            if isinstance(step, StageTransition):
                waits = step.from_status in HUMAN_STATUSES
                own[step.from_stage][waits] += step.duration_ms / 1000
        for stage, (active, waiting) in own.items():
            times[stage].append((active, waiting))

    def spread(values: Sequence[float]) -> Spread:
        return Spread(percentile(values, 0.5), percentile(values, 0.9))

    return [
        StageLoad(
            stage,
            len(times[stage]),
            spread([active for active, _ in times[stage]]),
            spread([waiting for _, waiting in times[stage]]),
        )
        for stage in Stage
        if stage in times
    ]


def _queue(cards: Sequence[JobCard]) -> list[Queued]:
    groups: dict[tuple[Stage, Status], list[JobCard]] = defaultdict(list)
    for card in cards:
        if card.state.status in OPEN_STATUSES:
            groups[card.state.stage, card.state.status].append(card)
    return [
        Queued(stage, status, len(group), min(card.state.updated_at for card in group))
        for stage in Stage
        for status in Status
        if (group := groups.get((stage, status)))
    ]


def report(jobs: Jobs, window: Window, repository: str | None) -> SystemReport:
    seen = happened(jobs, window, repository)
    events = [event for _, own in seen for event in own]
    busy = [e.busy for e in events if isinstance(e, AgentRun) and e.busy is not None]
    installs = [box.install_ms for event in events if (box := _box(event)) is not None]
    names = [field.name for field in fields(BusyCalls)]
    return SystemReport(
        stages=_stages(seen),
        queue=_queue([card for card, _ in seen]),
        signs={sign: _count(seen, sign) for sign in SystemSign},
        repeated=(
            BusyCalls(**{name: sum(getattr(b, name) for b in busy) for name in names})
            if busy
            else None
        ),
        median_install_seconds=median(installs) / 1000 if installs else None,
        repositories=sorted({card.repository for card, _ in jobs}),
    )
