"""The run store's rows without a database: what a spine sent comes back unchanged. That
Postgres takes and returns such rows is for tests/integration/test_run_store.py."""

import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import cast

import pytest
from support.runs import JobScript, whole_job

from backend.dal.runs.rows import Detail, card_of, detail_rows, event_of
from common_lib.factory import (
    AgentName,
    ChecksOutcome,
    FactoryEvent,
    JobState,
    Lens,
    RiskBand,
    Stage,
    Status,
    TransitionName,
    event_seq,
    event_type,
)
from common_lib.models import BoxUse, Job, JobEvent

NOW = datetime(2026, 12, 30, 9, tzinfo=UTC)


def _there_and_back(event: FactoryEvent) -> FactoryEvent:
    ledger = JobEvent(event_id=event.event_id, at=event.at, seq=event_seq(event))
    rows = detail_rows(5, event)
    assert all(columns["position"] == 5 for _, columns in rows)
    stored = [table(**columns) for table, columns in rows]
    box = next((row for row in stored if isinstance(row, BoxUse)), None)
    detail = next((row for row in stored if row is not box), None)
    return event_of(ledger, event.job, cast("Detail | None", detail), box)


@pytest.mark.parametrize("event", whole_job(NOW), ids=event_type)
def test_an_event_comes_back_from_its_rows(event: FactoryEvent) -> None:
    assert _there_and_back(event) == event


def test_every_count_of_findings_keeps_its_place() -> None:
    settled = JobScript(NOW).settled(Lens.CODE, blockers=1, majors=2, minors=3, refuted=4)
    assert _there_and_back(settled) == settled


def test_what_was_not_measured_stays_unknown() -> None:
    job = JobScript(NOW)
    run = job.ran(AgentName.INTAKE, "claude-sonnet-5-6", "0.25")
    assert _there_and_back(run) == run
    # No box is no row, never a row of zeros.
    assert len(detail_rows(5, run)) == 1
    assert len(detail_rows(5, job.checked(ChecksOutcome.FAILED))) == 1


def test_a_start_after_the_end_comes_back_as_no_time() -> None:
    job = JobScript(NOW)
    job.wait(5).move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)
    late = job.wait(-1).move(TransitionName.SPEC_WRITTEN, Stage.SPEC_APPROVAL)
    assert late.since > late.at
    back = _there_and_back(late)
    assert getattr(back, "since", None) == late.at


def test_a_job_row_is_the_card_of_its_state() -> None:
    state = JobState.new(NOW)
    for event in whole_job(NOW):
        state = state.after(event)
    row = Job(
        id=uuid.uuid4(),
        issue="7",
        created_at=NOW,
        seq=state.seq,
        stage="verify",
        status="done",
        review_round=1,
        rule_band="medium",
        risk_band="high",
        pr=52,
        estimated_cost_usd=state.estimated_cost_usd,
        updated_at=NOW + timedelta(minutes=170),
        finished_at=NOW + timedelta(minutes=160),
    )
    card = card_of(row, "acme/shop")
    assert (card.id, card.repository, card.issue, card.created_at) == (row.id, "acme/shop", 7, NOW)
    assert card.state == replace(state, updated_at=row.updated_at)
    assert card.state.finished_at == row.finished_at
    assert (card.state.stage, card.state.status) == (Stage.VERIFY, Status.DONE)
    assert (card.state.rule_band, card.state.risk_band) == (RiskBand.MEDIUM, RiskBand.HIGH)
