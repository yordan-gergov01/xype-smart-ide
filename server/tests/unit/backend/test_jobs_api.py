"""The dashboard's reads and the live stream over HTTP: shapes, paging, team isolation
(ADR-0047). The stream ends when the fake clock passes the token's expiry, because the
in-process client only returns finished responses; tests/integration/test_hub_e2e.py
follows an open one."""

import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from support.backend import Harness, HarnessFactory, bearer, emitted
from support.clock import FakeClock
from support.runs import whole_job
from support.wire import batch, server_sent

START = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
NOW = START + timedelta(days=1)
type Headers = dict[str, str]


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock(NOW)


@pytest.fixture
def hub(harness_factory: HarnessFactory, clock: FakeClock) -> Harness:
    return harness_factory([], clock=clock)


async def _send(http: httpx.AsyncClient, headers: Headers, *issues: int, steps: int = 99) -> None:
    for issue in issues:
        events = whole_job(START + timedelta(minutes=issue), issue=issue)[:steps]
        response = await http.post("/api/v1/events", json=batch(events), headers=headers)
        assert response.status_code == 200, response.text


async def _get(
    http: httpx.AsyncClient, headers: Headers, path: str, **params: object
) -> Any:  # reason: parsed JSON
    response = await http.get(
        f"/api/v1/{path}", params={k: str(v) for k, v in params.items()}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_the_board_shows_open_jobs_by_stage(hub: Harness) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1)
        await _send(http, headers, 2, 3, steps=5)
        board = await _get(http, headers, "board", per_stage=1)
    columns = {column["stage"]: column for column in board["columns"]}
    assert list(columns)[:3] == ["intake", "spec", "spec-approval"]
    assert columns["spec-approval"]["total"] == 2
    (card,) = columns["spec-approval"]["jobs"]
    assert card == {
        "id": card["id"],
        "repository": "acme/shop",
        "issue": 3,
        "issue_url": "https://github.com/acme/shop/issues/3",
        "pr": None,
        "pr_url": None,
        "stage": "spec-approval",
        "status": "waiting-human",
        "review_round": 0,
        "rule_band": None,
        "risk_band": None,
        "estimated_cost_usd": 1.25,
        "created_at": "2026-12-01T09:03:00Z",
        "updated_at": "2026-12-01T09:13:00Z",
        "finished_at": None,
    }
    assert board["position"] == "31"
    assert sum(column["total"] for column in board["columns"]) == 2


async def test_jobs_are_paged_and_filtered(hub: Harness) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1, 2, 3)
        first = await _get(http, headers, "jobs", limit=2)
        second = await _get(http, headers, "jobs", limit=2, after=first["next"])
        active = await _get(http, headers, "jobs", status="active")
        done = await _get(http, headers, "jobs", stage="verify", status="done")
    assert [job["issue"] for job in first["jobs"]] == [3, 2]
    assert ([job["issue"] for job in second["jobs"]], second["next"]) == ([1], None)
    assert (len(active["jobs"]), len(done["jobs"])) == (0, 3)
    assert done["jobs"][0]["pr_url"] == "https://github.com/acme/shop/pull/52"


async def test_a_jobs_history_is_paged(hub: Harness) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1)
        job = (await _get(http, headers, "jobs"))["jobs"][0]
        assert await _get(http, headers, f"jobs/{job['id']}") == job
        path = f"jobs/{job['id']}/history"
        first = await _get(http, headers, path, limit=11)
        rest = await _get(http, headers, path, limit=11, after=first["next"])
    entries = [*first["entries"], *rest["entries"]]
    assert (len(entries), rest["next"]) == (21, None)
    assert [e["type"] for e in entries[:3]] == ["job.created", "agent.finished", "job.transition"]
    assert entries[1]["estimated_cost_usd"] == 0.25
    gate = next(e for e in entries if e.get("name") == "gate.passed")
    assert (gate["band"], gate["duration_ms"], gate["from_stage"]) == ("medium", 300_000, "gate")
    built = next(e for e in entries if e.get("agent") == "builder")
    assert (built["tools"]["command"], built["busy"]["overloaded"]) == (16, 2)
    assert (built["tokens"]["cache_read"], built["box"]["peak_mb"]) == (3_000_000_000, 812)
    assert (built["instructions"], built["claude_version"]) == ("0123456789ab", "2.1.353")
    # Nobody counted for the first agent: that is not the same as nothing.
    assert (entries[1]["tools"], entries[1]["tokens"], entries[1]["box"]) == (None, None, None)
    checks = next(e for e in entries if e["type"] == "checks.finished")
    assert (checks["outcome"], checks["box"]["installed"]) == ("passed", True)
    assert checks["box"]["peak_mb"] is None
    trouble = next(e for e in entries if e["type"] == "trouble.recorded")
    assert (trouble["trouble"], trouble["stage"]) == ("docker", "gate")
    verdict = next(e for e in entries if e["type"] == "verdict.recorded")
    assert (verdict["lens"], verdict["verdict"], verdict["review_round"]) == ("code", "pass", 1)
    findings = next(e for e in entries if e["type"] == "findings.settled")
    assert (findings["lens"], findings["minors"], findings["refuted"]) == ("code", 2, 0)
    answer = next(e for e in entries if e["type"] == "answer.checked")
    assert (answer["agent"], answer["accepted"]) == ("reviewer-code", True)


async def test_spending_and_cycle_time(hub: Harness) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1)
        spending = await _get(http, headers, "spending")
        cycle = await _get(http, headers, "cycle-time", **{"from": "2026-12-01"})
        before = await _get(http, headers, "cycle-time", to="2026-11-30")
    assert (spending["first"], spending["last"]) == ("2026-11-03", "2026-12-02")
    assert spending["total"] == {"runs": 4, "estimated_cost_usd": 3.75}
    assert [row["model"] for row in spending["by_model"]] == [
        "claude-fable-5-2",
        "claude-opus-5-5",
        "claude-sonnet-5-5",
    ]
    assert [row["stage"] for row in spending["by_stage"]] == ["intake", "spec", "build", "review"]
    assert spending["by_day"] == [{"day": "2026-12-01", "runs": 4, "estimated_cost_usd": 3.75}]
    assert (cycle["jobs"], cycle["total"]["median_seconds"]) == (1, 6000)
    assert cycle["waiting"]["median_seconds"] == 3600
    assert cycle["stages"][0]["stage"] == "intake"
    assert (before["jobs"], before["total"], before["stages"]) == (0, None, [])


async def test_the_evaluation_of_ended_jobs(hub: Harness) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1)
        report = await _get(http, headers, "evaluation")
        before = await _get(http, headers, "evaluation", to="2026-11-30")
    assert (report["first"], report["last"]) == ("2026-11-03", "2026-12-02")
    jobs = report["jobs"]
    assert (jobs["merged"], jobs["rejected"], jobs["extra_builds"]) == (1, 0, 0)
    once = {"hits": 1, "of": 1}
    assert jobs["first_time"] == {"spec": once, "checks": once, "review": once}
    assert report["merged_work"]["estimated_cost_usd"] == 3.75
    assert report["checks"] == {"passed": 1, "failed": 0, "timed_out": 0, "stopped": 0}
    builder = next(row for row in report["agents"] if row["agent"] == "builder")
    assert builder["no_progress"] == {"hits": 0, "of": 1}
    assert builder["accepted"] == {"hits": 0, "of": 0}
    (code,) = report["lenses"]
    assert (code["changes"], code["findings"]["minors"]) == ({"hits": 0, "of": 1}, 2)
    assert (before["merged_work"], before["agents"], before["lenses"]) == (None, [], [])


@pytest.mark.parametrize(
    "path",
    [
        "board?per_stage=0",
        "jobs?limit=101",
        "jobs?stage=deploy",
        "jobs?after=x",
        "jobs/not-an-id",
        f"jobs/{uuid.uuid4()}/history?after=-1",
        f"jobs/{uuid.uuid4()}/history?after=9999999999999999999",
        "spending?from=2026-12-02&to=2026-12-01",
        "spending?from=2025-01-01&to=2026-12-01",
        "cycle-time?to=9999-12-31",
        "cycle-time?to=0001-01-01",
        "stream?job_id=x",
    ],
)
async def test_bad_queries_are_refused(hub: Harness, path: str) -> None:
    async with hub.client() as http:
        response = await http.get(f"/api/v1/{path}", headers=await bearer(hub))
    assert (response.status_code, response.json()) == (422, {"error": "invalid_request"})


READS = [
    "board",
    "jobs",
    "jobs/{id}",
    "jobs/{id}/history",
    "spending",
    "cycle-time",
    "evaluation",
    "stream",
]


@pytest.mark.parametrize("path", READS)
async def test_every_read_needs_a_token(hub: Harness, path: str) -> None:
    async with hub.client() as http:
        response = await http.get(f"/api/v1/{path.format(id=uuid.uuid4())}")
        # Never in the URL: it would end up in logs and browser history.
        in_url = await http.get(f"/api/v1/{path.format(id=uuid.uuid4())}?access_token=x")
    assert (response.status_code, in_url.status_code) == (401, 401)


async def test_another_teams_jobs_are_invisible(hub: Harness, clock: FakeClock) -> None:
    mine, theirs = await bearer(hub), await bearer(hub, team="Data", name="other")
    async with hub.client() as http:
        await _send(http, mine, 1, steps=5)
        job_id = (await _get(http, mine, "jobs"))["jobs"][0]["id"]
        board = await _get(http, theirs, "board")
        assert sum(column["total"] for column in board["columns"]) == 0
        assert (await _get(http, theirs, "jobs"))["jobs"] == []
        assert (await _get(http, theirs, "jobs", after=job_id))["jobs"] == []
        assert (await _get(http, theirs, "spending"))["total"]["runs"] == 0
        assert (await _get(http, theirs, "cycle-time"))["jobs"] == 0
        assert (await _get(http, theirs, "evaluation"))["jobs"]["merged"] == 0
        for path in (f"jobs/{job_id}", f"jobs/{job_id}/history", f"stream?job_id={job_id}"):
            response = await http.get(f"/api/v1/{path}", headers=theirs)
            assert (response.status_code, response.json()) == (404, {"error": "not_found"})
        text = await _follow(hub, http, theirs, clock, last_event_id="0")
    assert [message["event"] for message in server_sent(text)] == ["ready"]


async def _follow(
    hub: Harness,
    http: httpx.AsyncClient,
    headers: Headers,
    clock: FakeClock,
    *,
    last_event_id: str | None = None,
    query: str = "",
) -> str:
    """The whole stream from now until the token expires."""
    if last_event_id is not None:
        headers = {**headers, "Last-Event-ID": last_event_id}
    delivered = hub.runs.polls + 2
    request = asyncio.create_task(http.get(f"/api/v1/stream{query}", headers=headers))
    async with asyncio.timeout(20):
        while hub.runs.polls < delivered:  # noqa: ASYNC110 - a counter in a fake
            await asyncio.sleep(0.01)
    clock.advance(timedelta(hours=1))
    response = await asyncio.wait_for(request, timeout=5)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["x-accel-buffering"] == "no"
    assert response.headers["cache-control"] == "no-store"
    return response.text


async def test_the_stream_continues_a_board(hub: Harness, clock: FakeClock) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1, steps=3)
        position = (await _get(http, headers, "board"))["position"]
        await _send(http, headers, 2, steps=3)
        text = await _follow(hub, http, headers, clock, last_event_id=position)
    ready, *jobs = server_sent(text)
    assert ready == {"event": "ready", "id": position, "data": "{}"}
    assert [(m["event"], m["id"]) for m in jobs] == [("job", "4"), ("job", "5"), ("job", "6")]
    data = json.loads(jobs[-1]["data"])
    assert (data["type"], data["job"]["issue"]) == ("job.transition", 2)
    assert data["job"]["stage"] == "spec"


async def test_the_stream_starts_now_and_may_follow_one_job(hub: Harness, clock: FakeClock) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1, 2, steps=3)
        now = await _follow(hub, http, headers, clock)
        fresh = await bearer(hub, name="second")
        job = (await _get(http, fresh, "jobs"))["jobs"][-1]
        one = await _follow(
            hub, http, fresh, clock, last_event_id="0", query=f"?job_id={job['id']}"
        )
    assert server_sent(now) == [{"event": "ready", "id": "6", "data": "{}"}]
    assert [message["id"] for message in server_sent(one)] == ["0", "1", "2", "3"]


async def test_nothing_about_a_job_is_logged(hub: Harness, clock: FakeClock) -> None:
    headers = await bearer(hub)
    async with hub.client() as http:
        await _send(http, headers, 1)
        job_id = (await _get(http, headers, "jobs"))["jobs"][0]["id"]
        await _get(http, headers, f"jobs/{job_id}/history")
        await _follow(hub, http, headers, clock, last_event_id="0")
        metrics = (await http.get("/metrics")).text
    output = emitted(hub)
    assert "/api/v1/jobs/{job_id}/history" in output
    assert '"runs.events.stored"' in output
    for value in ("acme", job_id, headers["Authorization"]):
        assert value not in output
        assert value not in metrics
    # A stream's hours would drown the latency of real requests.
    assert 'request_duration_seconds_count{method="GET",route="/api/v1/stream"}' not in metrics
