"""The evaluation report in memory, and jobs with the report counted by hand."""

from collections.abc import Callable, Collection, Iterable, Sequence
from datetime import datetime
from decimal import Decimal

from common_lib.evaluation import (
    FIRST_TIME,
    HELPED,
    USED_UP,
    AgentWork,
    ChecksCount,
    Evaluation,
    Findings,
    JobResults,
    LensWork,
    MergedWork,
    Share,
)
from common_lib.factory import (
    AgentName,
    AgentRun,
    AnswerChecked,
    ChecksOutcome,
    ChecksRun,
    FactoryEvent,
    FindingsSettled,
    Lens,
    ReviewVerdict,
    RunOutcome,
    StageTransition,
    Status,
    TransitionName,
    Verdict,
)

type _Job = Sequence[FactoryEvent]


def percentile(values: Iterable[float], fraction: float) -> float:
    """Linear interpolation, as Postgres' `percentile_cont`."""
    ordered = sorted(values)
    place = fraction * (len(ordered) - 1)
    low = int(place)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (place - low)


def _share(values: Iterable[bool]) -> Share:
    known = list(values)
    return Share(sum(known), len(known))


def _steps(job: _Job) -> list[StageTransition]:
    return sorted((e for e in job if isinstance(e, StageTransition)), key=lambda step: step.seq)


def _names(job: _Job) -> list[TransitionName]:
    return [step.name for step in _steps(job)]


def _merged(job: _Job) -> bool:
    return TransitionName.MERGE_DONE in _names(job)


def _ends(step: FactoryEvent) -> bool:
    return isinstance(step, StageTransition) and (
        step.name is TransitionName.MERGE_DONE or step.to_status is Status.REJECTED
    )


def evaluate(jobs: Iterable[_Job], within: Callable[[datetime], bool]) -> Evaluation:
    ended = [job for job in jobs if any(_ends(event) and within(event.at) for event in job)]
    runs = [(job, [e for e in job if isinstance(e, AgentRun)]) for job in ended]
    rejected = [run for job, ran in runs if not _merged(job) for run in ran]
    return Evaluation(
        jobs=_results(ended),
        merged_work=_merged_work([ran for job, ran in runs if ran and _merged(job)]),
        rejected_cost_usd=_cost(rejected) if rejected else None,
        checks=_checks([e.outcome for job in ended for e in job if isinstance(e, ChecksRun)]),
        agents=_agents([event for job in ended for event in job]),
        lenses=_lenses([event for job in ended for event in job]),
    )


def _cost(runs: Iterable[AgentRun]) -> Decimal:
    return sum((run.estimated_cost_usd for run in runs), Decimal(0))


def _merged_work(jobs: Sequence[Sequence[AgentRun]]) -> MergedWork | None:
    if not jobs:
        return None
    return MergedWork(
        jobs=len(jobs),
        turns=percentile([sum(run.turns for run in ran) for ran in jobs], 0.5),
        agent_seconds=percentile([sum(run.duration_ms for run in ran) for ran in jobs], 0.5) / 1000,
        estimated_cost_usd=percentile([float(_cost(ran)) for ran in jobs], 0.5),
    )


def _checks(outcomes: Sequence[ChecksOutcome]) -> ChecksCount:
    return ChecksCount(**{str(outcome): outcomes.count(outcome) for outcome in ChecksOutcome})


def _results(jobs: Collection[_Job]) -> JobResults:
    merged = [_names(job) for job in jobs if _merged(job)]
    builds = [names.count(TransitionName.BUILD_DONE) for names in map(_names, jobs)]
    verified = {TransitionName.VERIFY_PASSED, TransitionName.VERIFY_FAILED}
    first = {
        stage: [
            next(step.name for step in _steps(job) if step.from_stage is stage)
            for job in jobs
            if any(step.from_stage is stage for step in _steps(job))
        ]
        for stage in FIRST_TIME
    }
    return JobResults(
        merged=len(merged),
        rejected=len(jobs) - len(merged),
        first_time={
            s: _share(name is FIRST_TIME[s] for name in names) for s, names in first.items()
        },
        untouched=_share(not set(names) & set(HELPED) for names in merged),
        stopped=_share(
            any(step.to_status is Status.NEEDS_HUMAN for step in _steps(job)) for job in jobs
        ),
        rebuilt=_share(count > 1 for count in builds if count),
        extra_builds=sum(count - 1 for count in builds if count),
        escaped=_share(
            TransitionName.VERIFY_FAILED in names for names in merged if verified & set(names)
        ),
    )


def _agents(events: Sequence[FactoryEvent]) -> list[AgentWork]:
    work = []
    for agent in AgentName:
        runs = [e for e in events if isinstance(e, AgentRun) and e.agent is agent]
        if not runs:
            continue
        stuck = [run.outcome is RunOutcome.NO_PROGRESS for run in runs if run.tools is not None]
        answers = [e for e in events if isinstance(e, AnswerChecked) and e.agent is agent]
        work.append(
            AgentWork(
                agent=agent,
                runs=len(runs),
                failed=sum(run.is_error for run in runs),
                used_up=sum(run.outcome in USED_UP for run in runs),
                no_progress=_share(stuck),
                accepted=_share(answer.accepted for answer in answers),
                median_turns=percentile([run.turns for run in runs], 0.5),
                median_seconds=percentile([run.duration_ms for run in runs], 0.5) / 1000,
                estimated_cost_usd=_cost(runs),
            )
        )
    return work


def _lenses(events: Sequence[FactoryEvent]) -> list[LensWork]:
    work = []
    for lens in Lens:
        verdicts = [e for e in events if isinstance(e, ReviewVerdict) and e.lens is lens]
        settled = [e for e in events if isinstance(e, FindingsSettled) and e.lens is lens]
        findings = Findings(
            reviews=len(settled),
            blockers=sum(e.blockers for e in settled),
            majors=sum(e.majors for e in settled),
            minors=sum(e.minors for e in settled),
            refuted=sum(e.refuted for e in settled),
        )
        if verdicts or settled:
            changes = _share(e.verdict is Verdict.CHANGES for e in verdicts)
            work.append(LensWork(lens, changes, findings if settled else None))
    return work


NOTHING = Share(0, 0)
NOTHING_COUNTED = Evaluation(
    jobs=JobResults(
        merged=0,
        rejected=0,
        first_time=dict.fromkeys(FIRST_TIME, NOTHING),
        untouched=NOTHING,
        stopped=NOTHING,
        rebuilt=NOTHING,
        extra_builds=0,
        escaped=NOTHING,
    ),
    merged_work=None,
    rejected_cost_usd=None,
    checks=ChecksCount(),
    agents=[],
    lenses=[],
)
