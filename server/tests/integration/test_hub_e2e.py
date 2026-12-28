"""One job, end to end: the real app on a loopback port, over Postgres and Redis as in
deploy/docker-compose.yml. A spine posts the job's events late, twice and out of order;
the dashboard's reads and an open event stream show it (slice 5.1's exit criterion)."""

import asyncio
import json
import random
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
import uvicorn
from support import containers
from support.backend import make_settings
from support.database import ROLES, alembic, postgres
from support.runs import whole_job
from support.wire import batch, server_sent

from backend.core.auth import auth_dependencies, client_admin
from backend.core.connections import create_database, create_redis_client
from backend.core.settings import BackendSettings
from backend.main import create_app
from common_lib.clock import SystemClock
from common_lib.factory import event_type

pytestmark = pytest.mark.integration

START = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=3)


@pytest.fixture(scope="module")
def settings() -> Iterator[BackendSettings]:
    redis_env = {
        "REDIS_PASSWORD": "test-only-default",
        "REDIS_BACKEND_USER": "backend",
        "REDIS_BACKEND_PASSWORD": "test-only-backend",
    }
    with postgres() as database, containers.redis(redis_env) as redis:
        alembic(database, ("upgrade", "head"))
        yield make_settings(
            db_host=database.host,
            db_port=database.port,
            db_user=ROLES["POSTGRES_APP_USER"],
            db_password=ROLES["POSTGRES_APP_PASSWORD"],
            redis_host=redis.get_container_host_ip(),
            redis_port=int(redis.get_exposed_port(6379)),
            redis_user="backend",
            redis_password="test-only-backend",
        )


async def _credentials(settings: BackendSettings) -> dict[str, str]:
    """A new team with one client, as `backend.admin_cli` creates them."""
    database, redis = create_database(settings), create_redis_client(settings)
    try:
        admin = client_admin(settings, auth_dependencies(settings, database, redis), SystemClock())
        team = f"team-{uuid.uuid4().hex}"
        await admin.create_team(team)
        client = await admin.create_client(team=team, email=f"{team}@x.test", display_name="D")
    finally:
        await redis.aclose()
        await database.dispose()
    return {"client_id": client.client_id, "client_secret": client.client_secret}


@asynccontextmanager
async def running_hub(settings: BackendSettings) -> AsyncIterator[str]:
    config = uvicorn.Config(
        create_app(settings), host="127.0.0.1", port=0, timeout_graceful_shutdown=2, log_config=None
    )
    server = uvicorn.Server(config)
    serving = asyncio.create_task(server.serve())
    try:
        async with asyncio.timeout(20):
            while not server.started:  # noqa: ASYNC110 - uvicorn offers only a flag
                await asyncio.sleep(0.02)
        port = server.servers[0].sockets[0].getsockname()[1]
        yield f"http://127.0.0.1:{port}/api/v1"
    finally:
        server.should_exit = True
        await serving


async def _messages(response: httpx.Response) -> AsyncIterator[dict[str, str]]:
    buffer = ""
    async for text in response.aiter_text():
        buffer += text
        *blocks, buffer = buffer.split("\n\n")
        for block in blocks:
            for message in server_sent(block):
                yield message


async def _until_done(
    http: httpx.AsyncClient, last_event_id: str, *, at_most: int = 99
) -> list[dict[str, Any]]:  # reason: parsed JSON
    """Follow the stream until the job is done and the feed is caught up, or a count."""
    seen: list[dict[str, Any]] = []
    headers = {"Last-Event-ID": last_event_id}
    async with asyncio.timeout(20), http.stream("GET", "/stream", headers=headers) as response:
        assert response.status_code == 200
        async for message in _messages(response):
            if message["event"] == "ready":
                assert message["id"] == last_event_id
                continue
            seen.append({"id": message["id"], **json.loads(message["data"])})
            if len(seen) >= at_most:
                break
    return seen


async def test_one_job_is_visible_live(settings: BackendSettings) -> None:
    credentials = await _credentials(settings)
    events = whole_job(START)
    mixed = random.Random(3).sample([*events, *events], 2 * len(events))  # noqa: S311 - test order
    async with running_hub(settings) as url, httpx.AsyncClient(base_url=url, timeout=10) as http:
        token = (await http.post("/auth/token", json=credentials)).json()["access_token"]
        http.headers["Authorization"] = f"Bearer {token}"
        position = (await http.get("/board")).json()["position"]
        assert position == "0"

        live = asyncio.create_task(_until_done(http, position, at_most=len(events)))
        await asyncio.sleep(0.2)
        accepted = 0
        for start in range(0, len(mixed), 7):
            response = await http.post("/events", json=batch(mixed[start : start + 7]))
            assert response.status_code == 200, response.text
            accepted += response.json()["accepted"]
        assert accepted == len(events)
        seen = await live

        # A dropped connection: the rest of the events, once each, from where it stopped.
        again = await _until_done(http, seen[3]["id"], at_most=len(events) - 4)
        (job,) = (await http.get("/jobs")).json()["jobs"]
        history = (await http.get(f"/jobs/{job['id']}/history")).json()["entries"]
        spending = (await http.get("/spending")).json()
        cycle = (await http.get("/cycle-time")).json()
        board = (await http.get("/board")).json()
        metrics = (await http.get(url.removesuffix("/api/v1") + "/metrics")).text

    assert [message["id"] for message in again] == [message["id"] for message in seen[4:]]
    assert seen[-1]["job"] == job
    assert (job["stage"], job["status"], job["risk_band"]) == ("verify", "done", "high")
    assert job["pr_url"] == "https://github.com/acme/shop/pull/52"
    assert [entry["type"] for entry in history] == [event_type(event) for event in events]
    assert spending["total"] == {"runs": 4, "estimated_cost_usd": 3.75}
    assert (cycle["jobs"], cycle["total"]["median_seconds"]) == (1, 6000)
    assert (board["position"], sum(c["total"] for c in board["columns"])) == (seen[-1]["id"], 0)
    assert f'xype_factory_events_total{{outcome="accepted"}} {len(events)}.0' in metrics
    assert "xype_factory_open_streams 0.0" in metrics
