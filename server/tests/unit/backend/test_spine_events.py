"""The hub accepts what the spine really sends: the events of one whole job, recorded by
the spine's own test (packages/factory-spine/src/cli-hub.test.ts)."""

import json
from pathlib import Path

from support.backend import Harness, bearer

RECORDED = (
    Path(__file__).resolve().parents[4]
    / "packages/factory-spine/src/testing/recordings/hub-events.json"
)


async def test_a_recorded_job_is_accepted_and_shown(healthy: Harness) -> None:
    events = json.loads(RECORDED.read_text("utf-8"))
    headers = await bearer(healthy)
    async with healthy.client() as http:
        for event in events:
            sent = await http.post("/api/v1/events", json={"events": [event]}, headers=headers)
            assert (sent.status_code, sent.json()) == (200, {"accepted": 1, "ignored": 0}), event
        (job,) = (await http.get("/api/v1/jobs", headers=headers)).json()["jobs"]
        history = (await http.get(f"/api/v1/jobs/{job['id']}/history", headers=headers)).json()
    assert (job["repository"], job["issue"]) == ("acme/shop", 5)
    assert (job["stage"], job["status"]) == ("verify", "done")
    assert job["pr"] is not None
    assert job["risk_band"] is not None
    kinds = {entry["type"] for entry in history["entries"]}
    assert kinds == {
        "job.created",
        "job.transition",
        "agent.finished",
        "verdict.recorded",
        "checks.finished",
        "findings.settled",
        "answer.checked",
    }
