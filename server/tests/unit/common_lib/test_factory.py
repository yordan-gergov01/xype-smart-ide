"""The factory's vocabulary matches the spine's and the pack's, and a job's state folds
from its events in any order."""

import random
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from support.runs import JobScript, whole_job

from common_lib.factory import (
    AgentName,
    JobState,
    Lens,
    RiskBand,
    Stage,
    Status,
    TransitionName,
)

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
        ("factory-pack/src/agents.ts", "AGENT_NAMES", AgentName),
        ("factory-pack/src/agents.ts", "REVIEW_LENSES", Lens),
    ],
    ids=lambda value: value if isinstance(value, str) and value.isupper() else "",
)
def test_vocabularies_match_the_typescript_ones(
    file: str, constant: str, words: type[Stage]
) -> None:
    assert _words(file, constant) == [str(word) for word in words]


def test_transitions_match_the_spines_events() -> None:
    text = (PACKAGES / "factory-spine/src/transitions.ts").read_text("utf-8")
    union = text.split("export type FactoryEvent =")[1].split(";\n\n")[0]
    assert re.findall(r"type: '([^']+)'", union) == [str(name) for name in TransitionName]


def test_state_does_not_depend_on_the_order_of_events() -> None:
    events = whole_job(START)
    expected = JobState.new(START)
    for event in events:
        expected = expected.after(event)
    for seed in range(50):
        shuffled = random.Random(seed).sample(events, len(events))  # noqa: S311 - a test order
        state = JobState.new(START)
        for event in shuffled:
            state = state.after(event)
        assert state == expected, seed


def test_a_late_lower_band_never_lowers_the_band() -> None:
    job, state = JobScript(START), JobState.new(START)
    low = job.move(TransitionName.GATE_PASSED, Stage.REVIEW, band=RiskBand.LOW)
    high = job.move(TransitionName.GATE_PASSED, Stage.REVIEW, band=RiskBand.HIGH)
    assert state.after(high).after(low).rule_band is RiskBand.HIGH
    assert state.after(low).after(high).rule_band is RiskBand.HIGH


def test_a_clock_set_back_gives_no_negative_time() -> None:
    job = JobScript(START)
    step = job.wait(-5).move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)
    assert step.at == START - timedelta(minutes=5)
    assert step.duration_ms == 0
