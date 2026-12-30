"""The reports over HTTP: their shape, their filters, the jobs behind a number and the
deadline."""

import asyncio
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from prometheus_client import CollectorRegistry
from support.auth import FakeRateLimiter
from support.backend import Harness, HarnessFactory, bearer
from support.clock import FakeClock
from support.evaluated_jobs import evaluated_jobs
from support.runs import FakeRunStore
from support.wire import batch

from backend.core.metrics import PrometheusFactoryMetrics
from backend.services.runs import RunDependencies, RunService
from common_lib.auth import Principal
from common_lib.errors import DependencyUnavailableError
from common_lib.evaluation import Evaluation, EvaluationFilter
from common_lib.runs import Window

START = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
DAY = {"from": "2026-12-01", "to": "2026-12-01"}


@pytest.fixture
def hub(harness_factory: HarnessFactory) -> Harness:
    return harness_factory([], clock=FakeClock(START + timedelta(days=2)))


async def _ask(hub: Harness, *questions: tuple[str, dict[str, str]]) -> list[Any]:
    # reason: Any - parsed JSON
    headers = await bearer(hub)
    async with hub.client() as http:
        events = evaluated_jobs(START)
        for start in range(0, len(events), 100):
            sent = await http.post(
                "/api/v1/events", json=batch(events[start : start + 100]), headers=headers
            )
            assert sent.status_code == 200, sent.text
        answers = [
            await http.get(f"/api/v1/{path}", params=params, headers=headers)
            for path, params in questions
        ]
    for answer in answers:
        assert answer.status_code == 200, answer.text
    return [answer.json() for answer in answers]


async def test_the_evaluation_of_ended_jobs(hub: Harness) -> None:
    (report,) = await _ask(hub, ("evaluation", DAY))
    jobs, before = report["jobs"], report["before"]
    assert (report["first"], report["last"]) == ("2026-12-01", "2026-12-01")
    assert (jobs["merged"], jobs["rejected"], jobs["extra_builds"]) == (4, 1, 2)
    assert jobs["shares"]["checks_first"] == {"hits": 2, "of": 4}
    assert (jobs["merged_work"]["estimated_cost_usd"], jobs["rejected_cost_usd"]) == (3.75, 1)
    assert (before["merged"], before["rejected_cost_usd"]) == (1, None)
    (week,) = report["weeks"]
    assert (week["monday"], week["shares"]) == ("2026-11-30", jobs["shares"])
    builder = next(row for row in report["agents"] if row["agent"] == "builder")
    assert builder["use"]["tools"]["command"] == 64
    assert builder["use"]["tokens"]["cache_read"] == 12_000_000_000
    intake = next(row for row in report["agents"] if row["agent"] == "intake")
    # Nobody counted for this agent: that is not the same as nothing.
    assert (intake["use"]["counted"], intake["use"]["tools"]) == (0, None)
    assert report["versions"][0]["instructions"] == "0123456789ab"
    assert report["choices"]["repositories"] == ["acme/shop"]


async def test_a_number_leads_to_its_jobs(hub: Harness) -> None:
    behind = {**DAY, "measure": "checks_first", "hit": "false"}
    rejected, failed, first, limited = await _ask(
        hub,
        ("evaluation/jobs", {**DAY, "ending": "rejected"}),
        ("evaluation/jobs", behind),
        ("evaluation/jobs", {**behind, "limit": "1"}),
        ("system/jobs", {**DAY, "sign": "max_turns"}),
    )
    assert [job["issue"] for job in rejected["jobs"]] == [3]
    assert sorted(job["issue"] for job in failed["jobs"]) == [2, 6]
    assert (len(first["jobs"]), first["next"]) == (1, first["jobs"][0]["id"])
    assert [job["issue"] for job in limited["jobs"]] == [3]


async def test_the_system_report(hub: Harness) -> None:
    report, elsewhere = await _ask(
        hub, ("system", DAY), ("system", {**DAY, "repository": "acme/pay"})
    )
    assert report["signs"]["docker"] == {"times": 2, "jobs": 2, "of": None}
    assert report["signs"]["max_turns"] == {"times": 1, "jobs": 1, "of": 11}
    assert report["median_install_seconds"] == 30.5
    assert report["queue"][0] == {
        "stage": "intake",
        "status": "active",
        "jobs": 1,
        "oldest": "2026-12-01T09:00:00Z",
    }
    assert (elsewhere["stages"], elsewhere["repeated"]) == ([], None)
    assert elsewhere["repositories"] == ["acme/shop"]


class _SlowStore(FakeRunStore):
    async def evaluation(
        self, team_id: uuid.UUID, window: Window, where: EvaluationFilter
    ) -> Evaluation:
        await asyncio.sleep(60)
        return await super().evaluation(team_id, window, where)


async def test_a_report_that_takes_too_long_gives_its_place_back() -> None:
    store = _SlowStore()
    service = RunService(
        RunDependencies(store, store),
        limiter=FakeRateLimiter(),
        metrics=PrometheusFactoryMetrics(CollectorRegistry()),
        clock=FakeClock(START),
        events_per_minute=1,
        report_seconds=0.05,
    )
    caller = Principal(uuid.uuid4(), uuid.uuid4(), "developer")
    window = Window(date(2026, 12, 1), date(2026, 12, 1))
    # More than there are places: those that wait for one end in time too.
    slow = [service.evaluation(caller, window, EvaluationFilter()) for _ in range(5)]
    async with asyncio.timeout(5):
        ended = await asyncio.gather(*slow, return_exceptions=True)
        assert {type(error) for error in ended} == {DependencyUnavailableError}
        assert (await service.spending(caller, window)).total.runs == 0
