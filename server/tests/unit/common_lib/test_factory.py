"""The factory's vocabulary matches the spine's and the pack's, and a job's state folds
from its events in any order."""

import itertools
import random
import re
from collections.abc import Iterable
from dataclasses import fields, replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from support.runs import JobScript, whole_job

from common_lib.evaluation import FIRST_TIME, HELPED
from common_lib.factory import (
    AgentName,
    BusyCalls,
    EventType,
    FactoryEvent,
    JobState,
    Lens,
    RiskBand,
    Stage,
    Status,
    ToolCalls,
    TransitionName,
    Trouble,
    Verdict,
    event_seq,
    event_type,
)
from common_lib.runs import history_order

PACKAGES = Path(__file__).resolve().parents[4] / "packages"
START = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)


def _words(file: str, constant: str) -> list[str]:
    text = (PACKAGES / file).read_text("utf-8")
    found = re.search(rf"export const {constant} = \[(.*?)\] as const", text, re.DOTALL)
    assert found, f"{constant} moved: compare it by hand and fix this test"
    return re.findall(r"'([^']+)'", found.group(1))


@pytest.mark.parametrize(
    ("file", "constant", "words"),
    [
        ("factory-spine/src/job.ts", "STAGES", Stage),
        ("factory-spine/src/job.ts", "STATUSES", Status),
        ("factory-spine/src/job.ts", "RISK_BANDS", RiskBand),
        ("factory-spine/src/run-facts.ts", "TROUBLES", Trouble),
        ("factory-pack/src/agents.ts", "AGENT_NAMES", AgentName),
        ("factory-pack/src/agents.ts", "REVIEW_LENSES", Lens),
    ],
    ids=lambda value: value if isinstance(value, str) and value.isupper() else "",
)
def test_vocabularies_match_the_typescript_ones(
    file: str, constant: str, words: type[Stage]
) -> None:
    found = _words(file, constant)
    if constant == "AGENT_NAMES":
        # They work outside every job, so no spine reports their runs.
        found = [name for name in found if name not in ("explorer", "retro", "triage")]
    assert found == [str(word) for word in words]


def test_counted_words_match_the_typescript_ones() -> None:
    tools = _words("factory-spine/src/run-facts.ts", "TOOL_WORDS")
    assert tools == [field.name for field in fields(ToolCalls)]
    busy = _words("factory-spine/src/runner.ts", "BUSY")
    assert busy == [field.name for field in fields(BusyCalls)]


def test_the_report_counts_as_the_scores_do() -> None:
    text = (PACKAGES / "factory-spine/src/scores.ts").read_text("utf-8")
    helped = text.split("const HELPED: readonly EventType[] = [")[1].split("]")[0]
    assert re.findall(r"'([^']+)'", helped) == [str(name) for name in HELPED]
    first = re.findall(r"firstTime\(jobs, '([^']+)', '([^']+)'\)", text)
    assert first == [(str(stage), str(name)) for stage, name in FIRST_TIME.items()]


def test_transitions_match_the_spines_events() -> None:
    text = (PACKAGES / "factory-spine/src/transitions.ts").read_text("utf-8")
    union = text.split("export type FactoryEvent =")[1].split(";\n\n")[0]
    assert re.findall(r"type: '([^']+)'", union) == [str(name) for name in TransitionName]


def _folded(events: Iterable[FactoryEvent]) -> JobState:
    state = JobState.new(START)
    for event in events:
        state = state.after(event)
    return state


def test_a_new_job_waits_for_its_intake() -> None:
    assert JobState.new(START) == JobState(
        seq=0,
        stage=Stage.INTAKE,
        status=Status.ACTIVE,
        review_round=0,
        rule_band=None,
        risk_band=None,
        pr=None,
        estimated_cost_usd=Decimal(0),
        updated_at=START,
        finished_at=None,
    )


def test_a_whole_job_folds_into_where_it_ended() -> None:
    events = whole_job(START)
    merged, end = START + timedelta(minutes=100), START + timedelta(minutes=160)
    done = JobState(
        seq=11,
        stage=Stage.VERIFY,
        status=Status.DONE,
        review_round=1,
        rule_band=RiskBand.MEDIUM,
        risk_band=RiskBand.HIGH,
        pr=52,
        estimated_cost_usd=Decimal("3.75"),
        updated_at=end,
        finished_at=end,
    )
    assert _folded(events) == done
    before = replace(done, seq=10, status=Status.ACTIVE, updated_at=merged, finished_at=None)
    assert _folded(events[:-1]) == before


def test_a_repeated_place_in_the_history_changes_nothing() -> None:
    first = JobScript(START).move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)
    other = JobScript(START).move(TransitionName.INTAKE_REJECTED, Stage.INTAKE, Status.REJECTED)
    assert _folded([first, other]).stage is Stage.SPEC


def test_the_newest_pull_request_stays() -> None:
    job = JobScript(START)
    old = job.move(TransitionName.PR_OPENED, Stage.MERGE, pr=1)
    new = job.move(TransitionName.PR_OPENED, Stage.MERGE, pr=2)
    assert [_folded(order).pr for order in ([old, new], [new, old])] == [2, 2]


def test_events_of_one_moment_have_a_fixed_order() -> None:
    job = JobScript(START)
    step = job.move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)
    events: list[FactoryEvent] = [
        job.created(),
        job.ran(AgentName.INTAKE, "opus", "0"),
        job.verdict(Lens.CODE, Verdict.PASS),
        step,
        job.move(TransitionName.SPEC_WRITTEN, Stage.SPEC_APPROVAL),
    ]
    assert [event_type(event) for event in events] == [
        EventType.JOB_CREATED,
        EventType.AGENT_FINISHED,
        EventType.VERDICT_RECORDED,
        EventType.JOB_TRANSITION,
        EventType.JOB_TRANSITION,
    ]
    assert [event_seq(event) for event in events] == [0, None, None, 1, 2]
    late_first = events[::-1]
    assert sorted(late_first, key=history_order) == events
    assert history_order(step) == (START, 7, 1, step.event_id)


def test_state_does_not_depend_on_the_order_of_events() -> None:
    events = whole_job(START)
    expected = _folded(events)
    for seed in range(50):
        shuffled = random.Random(seed).sample(events, len(events))  # noqa: S311 - a test order
        assert _folded(shuffled) == expected, seed


def test_a_late_lower_band_never_lowers_the_band() -> None:
    job, state = JobScript(START), JobState.new(START)
    low = job.move(TransitionName.GATE_PASSED, Stage.REVIEW, band=RiskBand.LOW)
    high = job.move(TransitionName.GATE_PASSED, Stage.REVIEW, band=RiskBand.HIGH)
    assert state.after(high).after(low).rule_band is RiskBand.HIGH
    assert state.after(low).after(high).rule_band is RiskBand.HIGH


def test_the_final_band_rises_with_a_later_gate() -> None:
    """A job sent back from its pull request passes a riskier gate before it is assessed
    again; the spine raises the final band at once."""
    job, new = JobScript(START), JobState.new(START)
    first = job.move(TransitionName.GATE_PASSED, Stage.REVIEW, band=RiskBand.LOW)
    assessed = job.move(TransitionName.RISK_ASSESSED, Stage.PR, band=RiskBand.MEDIUM)
    second = job.move(TransitionName.GATE_PASSED, Stage.REVIEW, band=RiskBand.HIGH)
    assert new.after(first).risk_band is None
    for order in itertools.permutations([first, assessed, second]):
        state = _folded(order)
        assert (state.rule_band, state.risk_band) == (RiskBand.HIGH, RiskBand.HIGH)


def test_a_clock_set_back_gives_no_negative_time() -> None:
    job = JobScript(START)
    step = job.wait(-5).move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)
    assert step.at == START - timedelta(minutes=5)
    assert step.duration_ms == 0
