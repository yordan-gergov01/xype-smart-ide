"""`JobFeed`: when it speaks, when it stops, and how many it allows."""

import asyncio
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
from prometheus_client import CollectorRegistry
from support.clock import FakeClock
from support.runs import FakeRunStore, whole_job

from backend.core.metrics import PrometheusFactoryMetrics
from backend.services.runs import FeedItem, FeedPolicy, FeedStarted, JobFeed, KeepAlive
from common_lib.auth import AccessClaims, Principal, RateLimitedError
from common_lib.errors import DependencyUnavailableError
from common_lib.runs import FeedEntry, JobNotFoundError

NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
POLICY = FeedPolicy(poll_seconds=0.001, keepalive_seconds=15, streams_per_user=2)


class Feeds:
    def __init__(self) -> None:
        self.clock, self.store = FakeClock(NOW), FakeRunStore()
        self.registry = CollectorRegistry()
        metrics = PrometheusFactoryMetrics(self.registry)
        self.feed = JobFeed(self.store, metrics=metrics, clock=self.clock, policy=POLICY)
        self.who = Principal(uuid.uuid4(), uuid.uuid4(), "developer")
        self.claims = AccessClaims(self.who, uuid.uuid4(), NOW + timedelta(minutes=15), NOW)

    async def open(self, after: int | None = None) -> AsyncIterator[FeedItem]:
        return await self.feed.open(self.claims, after=after, job_id=None)

    @property
    def streams(self) -> float | None:
        return self.registry.get_sample_value("xype_factory_open_streams")


@pytest.fixture
def feeds() -> Feeds:
    return Feeds()


async def test_it_delivers_events_as_they_arrive_in_pages(feeds: Feeds) -> None:
    items = await feeds.open()
    assert await anext(items) == FeedStarted(0)
    for issue in range(1, 11):
        await feeds.store.append(feeds.who, whole_job(NOW, issue=issue))
    entries = [await anext(items) for _ in range(150)]
    assert all(isinstance(entry, FeedEntry) for entry in entries)
    assert [e.position for e in entries if isinstance(e, FeedEntry)] == list(range(1, 151))


async def test_it_keeps_a_quiet_connection_alive(feeds: Feeds) -> None:
    items = await feeds.open()
    await anext(items)
    waiting = asyncio.ensure_future(anext(items))
    await asyncio.sleep(0.05)
    feeds.clock.advance(timedelta(seconds=14))
    await asyncio.sleep(0.05)
    assert not waiting.done()
    feeds.clock.advance(timedelta(seconds=1))
    assert await asyncio.wait_for(waiting, timeout=5) == KeepAlive()


async def test_it_ends_when_the_token_expires(feeds: Feeds) -> None:
    items = await feeds.open()
    await anext(items)
    feeds.clock.advance(timedelta(minutes=15))
    assert [item async for item in items] == []
    assert feeds.streams == 0


async def test_it_ends_quietly_when_the_store_goes_down(feeds: Feeds) -> None:
    items = await feeds.open()
    await anext(items)
    feeds.store.down = True
    assert [item async for item in items] == []
    with pytest.raises(DependencyUnavailableError):
        await feeds.open()


async def test_an_unknown_job_is_refused_before_it_starts(feeds: Feeds) -> None:
    with pytest.raises(JobNotFoundError):
        await feeds.feed.open(feeds.claims, after=None, job_id=uuid.uuid4())


async def test_a_user_has_a_limited_number_of_streams(feeds: Feeds) -> None:
    # Three pass the first check together; the third ends as soon as it starts.
    first, second, third = [await feeds.open() for _ in range(3)]
    await anext(first)
    await anext(second)
    assert [item async for item in third] == []
    assert feeds.streams == 2
    with pytest.raises(RateLimitedError):
        await feeds.open()
    feeds.clock.advance(timedelta(minutes=15))
    assert [item async for item in first] == []
    await anext(await feeds.open())
