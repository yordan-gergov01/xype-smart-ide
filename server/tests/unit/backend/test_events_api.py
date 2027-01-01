"""`POST /api/v1/events` over HTTP: what it takes, what it refuses, and that nothing
refused is echoed or logged (rule 07, ADR-0047)."""

import copy
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from support.backend import Harness, HarnessFactory, bearer, emitted
from support.clock import FakeClock
from support.runs import BOX, JobScript, measured, whole_job
from support.wire import batch, wire

from common_lib.factory import AgentName, ChecksOutcome, Lens, Trouble, Verdict
from common_lib.runs import JobFilter

START = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
NOW = START + timedelta(days=1)
URL = "/api/v1/events"
SECRET = "SECRET src/billing.py def pay()"


@pytest.fixture
def hub(harness_factory: HarnessFactory) -> Harness:
    return harness_factory([], clock=FakeClock(NOW))


async def _post(hub: Harness, body: object) -> tuple[int, Any]:  # reason: parsed JSON
    headers = await bearer(hub)
    async with hub.client() as http:
        response = await http.post(URL, json=body, headers=headers)
    return response.status_code, response.json()


async def test_a_batch_is_stored_once(hub: Harness) -> None:
    headers, body = await bearer(hub), batch(whole_job(START))
    async with hub.client() as http:
        first = await http.post(URL, json=body, headers=headers)
        again = await http.post(URL, json=body, headers=headers)
        listed = (await http.get("/api/v1/jobs", headers=headers)).json()["jobs"]
    assert (first.status_code, first.json()) == (200, {"accepted": 21, "ignored": 0})
    assert again.json() == {"accepted": 0, "ignored": 21}
    assert [(job["issue"], job["status"]) for job in listed] == [(7, "done")]


async def test_a_token_is_required(hub: Harness) -> None:
    async with hub.client() as http:
        response = await http.post(URL, json=batch(whole_job(START)))
    assert (response.status_code, response.json()) == (401, {"error": "invalid_token"})


def _samples() -> dict[str, dict[str, Any]]:  # reason: JSON built by hand
    events = whole_job(START)
    by_name = {getattr(event, "name", None): wire(event) for event in events}
    job = JobScript(START)
    return {
        "created": wire(events[0]),
        "run": wire(events[1]),
        "step": by_name["spec.approved"],
        "gate": by_name["gate.passed"],
        "pr": by_name["pr.opened"],
        "verdict": wire(job.verdict(Lens.CODE, Verdict.PASS)),
        "measured": wire(measured(job.ran(AgentName.BUILDER, "opus", "1"))),
        "checks": wire(job.checked(ChecksOutcome.FAILED, BOX)),
        "trouble": wire(job.troubled(Trouble.DOCKER)),
        "findings": wire(job.settled(Lens.CODE, majors=1)),
        "answer": wire(job.answered(AgentName.INTAKE)),
    }


MISSING = object()
FUTURE = (NOW + timedelta(hours=1)).isoformat()


@pytest.mark.parametrize(
    ("sample", "path", "value"),
    [
        # Unknown fields, at every level.
        ("created", "title", SECRET),
        ("created", "job.path", SECRET),
        ("run", "session_id", "0c3f"),
        ("step", "left.note", SECRET),
        ("step", "entered.note", SECRET),
        # Words outside the vocabularies, and free text in the two open fields.
        ("created", "type", "job.deleted"),
        ("step", "name", SECRET),
        ("step", "actor", "agent"),
        ("step", "entered.stage", "deploy"),
        ("run", "agent", "planner"),
        ("run", "outcome", "error_unheard_of"),
        ("run", "model", "src/billing.py"),
        ("run", "model", "claude-opus\nx"),
        ("created", "job.repository", "Acme/Shop"),
        ("created", "job.repository", "acme/.."),
        ("created", "job.repository", "acme/shop/src/billing.py"),
        ("verdict", "lens", "speed"),
        ("findings", "title", SECRET),
        ("findings", "lens", SECRET),
        ("findings", "majors", "1"),
        ("findings", "minors", -1),
        ("findings", "blockers", MISSING),
        # More refuted than raised.
        ("findings", "refuted", 2),
        ("answer", "agent", "planner"),
        ("answer", "accepted", 1),
        ("answer", "problem", SECRET),
        # Shapes: no coercion of numbers, booleans or times.
        ("run", "turns", "12"),
        ("run", "turns", -1),
        ("run", "is_error", 0),
        ("run", "estimated_cost_usd", "0.1"),
        ("run", "estimated_cost_usd", -0.1),
        ("created", "job.issue", 0),
        ("created", "job.issue", 10**10),
        ("created", "job.issue", "7"),
        ("created", "job.issue", "abc-12"),
        ("created", "job.issue", "ABC-12 Fix the login"),
        ("created", "job.issue", "https://acme.atlassian.net/browse/ABC-12"),
        ("created", "event_id", "event-1"),
        ("created", "at", 1_796_115_600),
        ("created", "at", "2026-12-01T09:00:00"),
        ("created", "at", "0001-01-01T00:00:00+14:00"),
        ("step", "seq", 0),
        # What a run used: numbers and fixed words, whole groups, and nothing else.
        ("measured", "tools.bash", 1),
        ("measured", "tools.read", "11"),
        ("measured", "tools.read", MISSING),
        ("measured", "busy.overloaded", -1),
        ("measured", "tokens.input", 1.5),
        ("measured", "tokens.model", SECRET),
        ("measured", "instructions", "You are a careful builder"),
        ("measured", "instructions", "0123456789AB"),
        ("measured", "claude_version", "2.1.353 src/billing.py"),
        ("measured", "box.installed", 1),
        ("measured", "box.log", SECRET),
        ("measured", "box.cpu_ms", MISSING),
        ("checks", "outcome", SECRET),
        ("checks", "log", SECRET),
        ("trouble", "trouble", "coffee"),
        ("trouble", "message", SECRET),
        # Fields that belong to other transitions, or are missing.
        ("step", "band", "low"),
        ("gate", "band", MISSING),
        ("step", "pr", 5),
        ("created", "job.created_at", MISSING),
        # The future.
        ("created", "at", FUTURE),
        ("created", "job.created_at", FUTURE),
        ("step", "left.since", FUTURE),
    ],
)
async def test_anything_outside_the_contract_refuses_the_batch(
    hub: Harness, sample: str, path: str, value: object
) -> None:
    good = _samples()["created"]
    bad = copy.deepcopy(_samples()[sample])
    *parents, field = path.split(".")
    target = bad
    for parent in parents:
        target = target[parent]
    if value is MISSING:
        del target[field]
    else:
        target[field] = value
    status, body = await _post(hub, {"events": [good, bad]})
    assert (status, body) == (422, {"error": "invalid_request"})
    team = await hub.auth.users.find_team("Web")
    assert team is not None
    assert await hub.runs.jobs(team, JobFilter(), after=None, limit=1) == []
    assert "SECRET" not in emitted(hub)


@pytest.mark.parametrize(
    "sample", ["created", "run", "step", "gate", "pr", "verdict", "measured", "checks", "trouble"]
)
async def test_every_sample_is_valid_on_its_own(hub: Harness, sample: str) -> None:
    status, body = await _post(hub, {"events": [_samples()[sample]]})
    assert (status, body) == (200, {"accepted": 1, "ignored": 0})


async def test_a_long_javascript_cost_is_rounded(hub: Harness) -> None:
    run = {**_samples()["run"], "estimated_cost_usd": 0.12345678901234568}
    assert (await _post(hub, {"events": [run]}))[0] == 200
    team = await hub.auth.users.find_team("Web")
    assert team is not None
    (card,) = await hub.runs.jobs(team, JobFilter(), after=None, limit=1)
    assert str(card.state.estimated_cost_usd) == "0.123457"


@pytest.mark.parametrize("count", [0, 101])
async def test_a_batch_has_1_to_100_events(hub: Harness, count: int) -> None:
    job = JobScript(START)
    events = [job.ran(AgentName.BUILDER, "opus", "0") for _ in range(count)]
    assert await _post(hub, batch(events)) == (422, {"error": "invalid_request"})


async def test_a_full_batch_fits_the_size_limit(hub: Harness) -> None:
    job = JobScript(START, repository=f"{'o' * 39}/{'r' * 100}", issue=9_999_999_999)
    events = [
        measured(job.ran(AgentName.REVIEWER_SECURITY, "claude-" + "x" * 56, "9999.123456"))
        for _ in range(100)
    ]
    assert (await _post(hub, batch(events)))[0] == 200


@pytest.mark.parametrize("chunked", [False, True], ids=["declared", "chunked"])
async def test_an_oversized_body_is_refused(hub: Harness, chunked: bool) -> None:
    async def chunks() -> AsyncIterator[bytes]:
        for _ in range(200):
            yield b" " * 1024

    content = chunks() if chunked else b" " * 200 * 1024
    async with hub.client() as http:
        response = await http.post(URL, content=content, headers=await bearer(hub))
    assert (response.status_code, response.json()) == (413, {"error": "body_too_large"})


async def test_events_have_their_own_rate_limit(harness_factory: HarnessFactory) -> None:
    hub = harness_factory([], clock=FakeClock(NOW), event_limit_per_minute=100)
    headers, job = await bearer(hub), JobScript(START)
    events = [job.ran(AgentName.BUILDER, "opus", "0") for _ in range(120)]
    async with hub.client() as http:
        first = await http.post(URL, json=batch(events[:90]), headers=headers)
        second = await http.post(URL, json=batch(events[90:]), headers=headers)
        # Reads are not held back by it.
        read = await http.get("/api/v1/jobs", headers=headers)
    assert (first.status_code, second.status_code, read.status_code) == (200, 429, 200)
    assert int(second.headers["retry-after"]) >= 1


async def test_a_store_that_is_down_answers_503(hub: Harness) -> None:
    hub.runs.down = True
    assert await _post(hub, batch(whole_job(START))) == (503, {"error": "unavailable"})


async def test_accepted_events_are_counted_once(hub: Harness) -> None:
    headers, body = await bearer(hub), batch(whole_job(START))
    async with hub.client() as http:
        for _ in range(2):
            await http.post(URL, json=body, headers=headers)
        metrics = (await http.get("/metrics")).text
    for line in (
        'xype_factory_events_total{outcome="accepted"} 21.0',
        'xype_factory_events_total{outcome="ignored"} 21.0',
        'xype_factory_transitions_total{outcome="waiting-human",stage="spec"} 1.0',
        'xype_factory_transitions_total{outcome="active",stage="merge"} 1.0',
        'xype_factory_stage_duration_seconds_sum{stage="spec-approval",status="waiting-human"} '
        "1200.0",
        "xype_factory_review_rounds_count 1.0",
        'xype_factory_risk_bands_total{band="high"} 1.0',
        'xype_factory_agent_runs_total{model="opus",outcome="success"} 2.0',
        'xype_factory_estimated_cost_usd_total{model="opus"} 3.0',
    ):
        assert line in metrics
    # Never a label a client chooses, or an id.
    assert "claude-opus" not in metrics
    assert "acme" not in metrics
