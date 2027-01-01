"""The run store in memory (rule 03), and one job's events for the tests. The shared
contract in support/contracts/runs.py holds the fake to the Postgres adapter's behaviour."""

import itertools
import uuid
from collections import defaultdict
from collections.abc import Callable, Hashable, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from common_lib.auth import Principal
from common_lib.errors import DependencyUnavailableError
from common_lib.evaluation import Behind, Evaluation, EvaluationFilter
from common_lib.factory import (
    HUMAN_STATUSES,
    OPEN_STATUSES,
    Actor,
    AgentName,
    AgentRun,
    AnswerChecked,
    BoxUse,
    BusyCalls,
    ChecksOutcome,
    ChecksRun,
    FactoryEvent,
    FindingsSettled,
    IssueRef,
    JobCreated,
    JobRef,
    JobState,
    Lens,
    ReviewVerdict,
    RiskBand,
    RunOutcome,
    Stage,
    StageTransition,
    Status,
    Tokens,
    ToolCalls,
    TransitionName,
    Trouble,
    TroubleRecorded,
    Verdict,
    event_seq,
    event_type,
)
from common_lib.runs import (
    Appended,
    Board,
    BoardColumn,
    CycleTime,
    FeedEntry,
    HistoryEntry,
    JobCard,
    JobFilter,
    Spend,
    Spending,
    Spread,
    StageTime,
    Window,
    history_order,
)
from common_lib.system import SystemReport, SystemSign
from common_lib.tuning import TOP_MODELS
from support import system
from support.evaluation import ended, evaluate, is_behind, percentile


@dataclass(frozen=True)
class _Stored:
    position: int
    team_id: uuid.UUID
    job_id: uuid.UUID
    event: FactoryEvent


def _spread(values: Sequence[float]) -> Spread:
    return Spread(percentile(values, 0.5), percentile(values, 0.9))


def _spend(runs: Sequence[AgentRun]) -> Spend:
    return Spend(len(runs), sum((run.estimated_cost_usd for run in runs), Decimal(0)))


def _grouped[K: Hashable](runs: Sequence[AgentRun], key: Callable[[AgentRun], K]) -> dict[K, Spend]:
    groups: dict[K, list[AgentRun]] = defaultdict(list)
    for run in runs:
        groups[key(run)].append(run)
    return {name: _spend(group) for name, group in groups.items()}


class FakeRunStore:
    """`RunStore` and `RunQueries` in one. `down=True` simulates Postgres down."""

    def __init__(self) -> None:
        self.down = False
        # How often a feed asked; a second time means its first page was delivered.
        self.polls = 0
        self._positions = itertools.count(1)
        self._events: list[_Stored] = []
        self._jobs: dict[tuple[Principal, JobRef], JobCard] = {}

    def _check(self) -> None:
        if self.down:
            raise DependencyUnavailableError("database")

    async def append(self, reporter: Principal, events: Sequence[FactoryEvent]) -> Appended:
        self._check()
        accepted = [event for event in events if self._add(reporter, event)]
        return Appended(accepted, len(events) - len(accepted))

    def _add(self, reporter: Principal, event: FactoryEvent) -> bool:
        team = reporter.team_id
        ref, key = event.job, (reporter, event.job)
        new = JobState.new(ref.created_at)
        card = self._jobs.setdefault(
            key, JobCard(uuid.uuid4(), ref.repository, ref.issue, ref.created_at, new)
        )
        seq = event_seq(event)
        mine = [s.event for s in self._events if s.job_id == card.id]
        if any(e.event_id == event.event_id for e in mine):
            return False
        if seq is not None and any(event_seq(e) == seq for e in mine):
            return False
        self._jobs[key] = replace(card, state=card.state.after(event))
        self._events.append(_Stored(next(self._positions), team, card.id, event))
        return True

    def _cards(self, team_id: uuid.UUID) -> list[JobCard]:
        """Newest first."""
        mine = [card for (owner, _), card in self._jobs.items() if owner.team_id == team_id]
        return sorted(mine, key=lambda card: (card.created_at, card.id), reverse=True)

    async def position(self, team_id: uuid.UUID) -> int:
        self._check()
        return max((s.position for s in self._events if s.team_id == team_id), default=0)

    async def board(self, team_id: uuid.UUID, *, per_stage: int) -> Board:
        open_jobs = [c for c in self._cards(team_id) if c.state.status in OPEN_STATUSES]
        by_stage = {s: [c for c in open_jobs if c.state.stage is s] for s in Stage}
        columns = [BoardColumn(s, len(jobs), jobs[:per_stage]) for s, jobs in by_stage.items()]
        return Board(await self.position(team_id), columns)

    async def jobs(
        self, team_id: uuid.UUID, where: JobFilter, *, after: uuid.UUID | None, limit: int
    ) -> Sequence[JobCard]:
        self._check()
        cards = self._cards(team_id)
        if after is not None:
            ids = [card.id for card in cards]
            cards = cards[ids.index(after) + 1 :] if after in ids else []
        return [
            card
            for card in cards
            if where.stage in (None, card.state.stage) and where.status in (None, card.state.status)
        ][:limit]

    async def job(self, team_id: uuid.UUID, job_id: uuid.UUID) -> JobCard | None:
        self._check()
        return next((card for card in self._cards(team_id) if card.id == job_id), None)

    async def history(
        self, team_id: uuid.UUID, job_id: uuid.UUID, *, after: int | None, limit: int
    ) -> Sequence[HistoryEntry]:
        self._check()
        mine = [s for s in self._events if (s.team_id, s.job_id) == (team_id, job_id)]
        mine.sort(key=lambda s: history_order(s.event))
        if after is not None:
            positions = [s.position for s in mine]
            mine = mine[positions.index(after) + 1 :] if after in positions else []
        return [HistoryEntry(s.position, s.event) for s in mine[:limit]]

    async def feed(
        self, team_id: uuid.UUID, *, after: int, job_id: uuid.UUID | None, limit: int
    ) -> Sequence[FeedEntry]:
        self._check()
        self.polls += 1
        cards = {card.id: card for card in self._cards(team_id)}
        return [
            FeedEntry(s.position, event_type(s.event), s.event.at, cards[s.job_id])
            for s in self._events
            if s.team_id == team_id and s.position > after and job_id in (None, s.job_id)
        ][:limit]

    async def spending(self, team_id: uuid.UUID, window: Window) -> Spending:
        self._check()
        runs = [
            s.event
            for s in self._events
            if s.team_id == team_id
            and isinstance(s.event, AgentRun)
            and _within(s.event.at, window)
        ]
        models = _grouped(runs, lambda run: run.model)
        top = sorted(models, key=lambda m: (-models[m].estimated_cost_usd, m))[:TOP_MODELS]
        return Spending(
            total=_spend(runs),
            by_model=_grouped(runs, lambda run: run.model if run.model in top else "other"),
            by_stage=_grouped(runs, lambda run: run.stage),
            by_day=_grouped(runs, lambda run: run.at.astimezone(UTC).date()),
        )

    async def cycle_time(self, team_id: uuid.UUID, window: Window) -> CycleTime:
        self._check()
        merges: dict[uuid.UUID, StageTransition] = {}
        for stored in self._events:
            event = stored.event
            if (
                stored.team_id == team_id
                and isinstance(event, StageTransition)
                and event.name is TransitionName.MERGE_DONE
                and _within(event.at, window)
            ):
                first = merges.get(stored.job_id, event)
                merges[stored.job_id] = min(first, event, key=lambda merge: merge.seq)
        if not merges:
            return CycleTime(0, None, None, ())
        times: dict[Stage, dict[uuid.UUID, list[float]]] = defaultdict(dict)
        for stored in self._events:
            event = stored.event
            merge = merges.get(stored.job_id)
            if merge and isinstance(event, StageTransition) and event.seq <= merge.seq:
                spent = times[event.from_stage].setdefault(stored.job_id, [0.0, 0.0])
                spent[event.from_status in HUMAN_STATUSES] += event.duration_ms / 1000
        waits = [sum(jobs.get(job, [0.0, 0.0])[1] for jobs in times.values()) for job in merges]
        totals = [(m.at - m.job.created_at).total_seconds() for m in merges.values()]
        stages = [
            StageTime(
                stage,
                len(times[stage]),
                working=_spread([spent[0] for spent in times[stage].values()]),
                waiting=_spread([spent[1] for spent in times[stage].values()]),
            )
            for stage in Stage
            if stage in times
        ]
        return CycleTime(len(merges), _spread(totals), _spread(waits), stages)

    def _histories(self, team_id: uuid.UUID) -> list[tuple[JobCard, list[FactoryEvent]]]:
        """Every job of the team with its events, newest first."""
        events: dict[uuid.UUID, list[FactoryEvent]] = defaultdict(list)
        for stored in self._events:
            events[stored.job_id].append(stored.event)
        return [(card, events[card.id]) for card in self._cards(team_id)]

    async def evaluation(
        self, team_id: uuid.UUID, window: Window, where: EvaluationFilter
    ) -> Evaluation:
        self._check()
        return evaluate([events for _, events in self._histories(team_id)], window, where)

    async def evaluated(
        self,
        team_id: uuid.UUID,
        window: Window,
        where: EvaluationFilter,
        behind: Behind | None,
        *,
        after: uuid.UUID | None,
        limit: int,
    ) -> Sequence[JobCard]:
        self._check()
        found = [
            card
            for card, events in self._histories(team_id)
            if any(is_behind(job, behind) for job in ended([events], window, where))
        ]
        return self._page(team_id, found, after, limit)

    async def system(
        self, team_id: uuid.UUID, window: Window, repository: str | None
    ) -> SystemReport:
        self._check()
        return system.report(self._histories(team_id), window, repository)

    async def showing(
        self,
        team_id: uuid.UUID,
        window: Window,
        sign: SystemSign,
        *,
        repository: str | None,
        after: uuid.UUID | None,
        limit: int,
    ) -> Sequence[JobCard]:
        self._check()
        seen = system.happened(self._histories(team_id), window, repository)
        found = [card for card, events in seen if system.shows(events, sign)]
        return self._page(team_id, found, after, limit)

    def _page(
        self, team_id: uuid.UUID, found: Sequence[JobCard], after: uuid.UUID | None, limit: int
    ) -> Sequence[JobCard]:
        ids = [card.id for card in self._cards(team_id)]
        if after is not None:
            later = set(ids[ids.index(after) + 1 :]) if after in ids else set()
            found = [card for card in found if card.id in later]
        return found[:limit]


def _within(at: datetime, window: Window) -> bool:
    return window.first <= at.astimezone(UTC).date() <= window.last


class JobScript:
    """Writes one job's events the way a spine would, minute by minute."""

    def __init__(self, created_at: datetime, *, repository: str = "acme/shop", issue: IssueRef = 7):
        self.ref = JobRef(repository, issue, created_at)
        self.now = created_at
        self._entered = created_at
        self._seq = 0
        self._at = (Stage.INTAKE, Status.ACTIVE)
        self._round = 0

    def created(self) -> JobCreated:
        return JobCreated(uuid.uuid4(), self.ref, self.ref.created_at)

    def wait(self, minutes: float) -> "JobScript":
        self.now += timedelta(minutes=minutes)
        return self

    def move(
        self,
        name: TransitionName,
        to_stage: Stage,
        to_status: Status = Status.ACTIVE,
        *,
        actor: Actor = Actor.SPINE,
        band: RiskBand | None = None,
        pr: int | None = None,
    ) -> StageTransition:
        self._seq += 1
        self._round += name is TransitionName.GATE_PASSED
        step = StageTransition(
            event_id=uuid.uuid4(),
            job=self.ref,
            at=self.now,
            seq=self._seq,
            name=name,
            actor=actor,
            from_stage=self._at[0],
            from_status=self._at[1],
            since=self._entered,
            to_stage=to_stage,
            to_status=to_status,
            review_round=self._round,
            band=band,
            pr=pr,
        )
        self._at, self._entered = (to_stage, to_status), self.now
        return step

    def ran(self, agent: AgentName, model: str, cost: str) -> AgentRun:
        return AgentRun(
            event_id=uuid.uuid4(),
            job=self.ref,
            at=self.now,
            stage=self._at[0],
            agent=agent,
            model=model,
            outcome=RunOutcome.SUCCESS,
            is_error=False,
            turns=12,
            duration_ms=90_000,
            estimated_cost_usd=Decimal(cost),
        )

    def checked(self, outcome: ChecksOutcome, box: BoxUse | None = None) -> ChecksRun:
        return ChecksRun(uuid.uuid4(), self.ref, self.now, self._at[0], outcome, 45_000, box)

    def troubled(self, trouble: Trouble) -> TroubleRecorded:
        return TroubleRecorded(uuid.uuid4(), self.ref, self.now, self._at[0], trouble)

    def verdict(self, lens: Lens, verdict: Verdict) -> ReviewVerdict:
        return ReviewVerdict(uuid.uuid4(), self.ref, self.now, lens, self._round, verdict)

    def settled(
        self, lens: Lens, *, blockers: int = 0, majors: int = 0, minors: int = 0, refuted: int = 0
    ) -> FindingsSettled:
        return FindingsSettled(
            event_id=uuid.uuid4(),
            job=self.ref,
            at=self.now,
            lens=lens,
            review_round=self._round,
            blockers=blockers,
            majors=majors,
            minors=minors,
            refuted=refuted,
        )

    def answered(self, agent: AgentName, *, accepted: bool = True) -> AnswerChecked:
        return AnswerChecked(uuid.uuid4(), self.ref, self.now, self._at[0], agent, accepted)


BOX = BoxUse(install_ms=30_000, installed=True, peak_mb=812, cpu_ms=64_000, out_of_memory=False)


def measured(run: AgentRun) -> AgentRun:
    """The run with all that a spine of today tells of it; every number is another one."""
    return replace(
        run,
        tools=ToolCalls(read=11, grep=12, glob=13, edit=14, write=15, command=16),
        busy=BusyCalls(rate_limit=1, overloaded=2, server_error=3, other=4),
        instructions="0123456789ab",
        claude_version="2.1.353",
        tokens=Tokens(input=1_000, output=2_000, cache_read=3_000_000_000, cache_write=4_000),
        box=BOX,
    )


OPUS, SONNET = "claude-opus-5-5", "claude-sonnet-5-5"


def whole_job(created_at: datetime, *, issue: IssueRef = 7) -> list[FactoryEvent]:
    """A job from its creation to the merge, in 100 minutes: 60 of them waiting for a
    person (20 for the spec, 40 for the merge). It costs 3.75. An hour later its deployed
    change is verified."""
    job, name = JobScript(created_at, issue=issue), TransitionName
    return [
        job.created(),
        job.wait(2).ran(AgentName.INTAKE, "claude-fable-5-2", "0.25"),
        job.move(name.INTAKE_ACCEPTED, Stage.SPEC),
        job.wait(8).ran(AgentName.SPEC_WRITER, OPUS, "1.00"),
        job.move(name.SPEC_WRITTEN, Stage.SPEC_APPROVAL, Status.WAITING_HUMAN),
        job.wait(20).move(name.SPEC_APPROVED, Stage.TESTS, actor=Actor.HUMAN),
        job.wait(5).move(name.TESTS_WRITTEN, Stage.BUILD),
        measured(job.wait(10).ran(AgentName.BUILDER, OPUS, "2.00")),
        job.move(name.BUILD_DONE, Stage.GATE),
        job.wait(5).checked(ChecksOutcome.PASSED, BoxUse(install_ms=31_000, installed=True)),
        job.troubled(Trouble.DOCKER),
        job.move(name.GATE_PASSED, Stage.REVIEW, band=RiskBand.MEDIUM),
        job.wait(4).ran(AgentName.REVIEWER_CODE, SONNET, "0.50"),
        job.answered(AgentName.REVIEWER_CODE),
        job.verdict(Lens.CODE, Verdict.PASS),
        job.settled(Lens.CODE, minors=2),
        job.move(name.REVIEW_PASSED, Stage.RISK),
        job.wait(3).move(name.RISK_ASSESSED, Stage.PR, band=RiskBand.HIGH),
        job.wait(3).move(name.PR_OPENED, Stage.MERGE, Status.WAITING_HUMAN, pr=52),
        job.wait(40).move(name.MERGE_DONE, Stage.VERIFY, actor=Actor.HUMAN),
        job.wait(60).move(name.VERIFY_PASSED, Stage.VERIFY, Status.DONE),
    ]
