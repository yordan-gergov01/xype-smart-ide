"""The live feed: a team's events as they are stored, resumable from any position.

It polls the ledger. A handful of dashboards asking once a second is cheap for Postgres,
every replica sees every event, and no broker or pub/sub is needed (ADR-0045, ADR-0047).
"""

import asyncio
import uuid
from collections import Counter
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import timedelta

import structlog

from backend.services.runs.ports import FactoryMetrics, RunQueries
from common_lib.auth import AccessClaims, RateLimitedError
from common_lib.clock import Clock
from common_lib.errors import DependencyUnavailableError
from common_lib.runs import FeedEntry, JobNotFoundError
from common_lib.tuning import (
    FEED_KEEPALIVE_SECONDS,
    FEED_PAGE,
    FEED_POLL_SECONDS,
    FEED_STREAMS_PER_USER,
)

logger = structlog.get_logger(__name__)


@dataclass(frozen=True, slots=True)
class FeedPolicy:
    poll_seconds: float = FEED_POLL_SECONDS
    keepalive_seconds: float = FEED_KEEPALIVE_SECONDS
    streams_per_user: int = FEED_STREAMS_PER_USER


@dataclass(frozen=True, slots=True)
class FeedStarted:
    """The first item: where the feed starts, so a client can resume before any event."""

    position: int


@dataclass(frozen=True, slots=True)
class KeepAlive:
    """Nothing happened; the connection is alive."""


type FeedItem = FeedStarted | FeedEntry | KeepAlive


class JobFeed:
    def __init__(
        self,
        queries: RunQueries,
        *,
        metrics: FactoryMetrics,
        clock: Clock,
        policy: FeedPolicy | None = None,
    ) -> None:
        self._queries = queries
        self._metrics = metrics
        self._clock = clock
        self._policy = policy or FeedPolicy()
        self._open: Counter[uuid.UUID] = Counter()

    async def open(
        self, claims: AccessClaims, *, after: int | None, job_id: uuid.UUID | None
    ) -> AsyncIterator[FeedItem]:
        """The feed after a position, or from now on. Everything that can be refused is
        refused here, before the first item. It ends when the access token expires, so a
        revoked user watches no longer than ADR-0014 allows."""
        principal = claims.principal
        if self._full(principal.user_id):
            raise RateLimitedError(self._policy.keepalive_seconds)
        if job_id is not None and await self._queries.job(principal.team_id, job_id) is None:
            raise JobNotFoundError
        start = await self._queries.position(principal.team_id) if after is None else after
        return self._follow(claims, start, job_id)

    def _full(self, user_id: uuid.UUID) -> bool:
        return self._open[user_id] >= self._policy.streams_per_user

    async def _follow(
        self, claims: AccessClaims, position: int, job_id: uuid.UUID | None
    ) -> AsyncIterator[FeedItem]:
        user_id = claims.principal.user_id
        # Counted once the body starts, so a client gone before that leaks no slot; checked
        # again because several requests may have passed the first check together.
        if self._full(user_id):
            return
        self._count(user_id, 1)
        try:
            yield FeedStarted(position)
            async for item in self._poll(claims, position, job_id):
                yield item
        except DependencyUnavailableError:
            # The response has started: end it, and the client reconnects where it was.
            logger.warning("runs.feed.interrupted", user_id=str(user_id))
        finally:
            self._count(user_id, -1)

    async def _poll(
        self, claims: AccessClaims, position: int, job_id: uuid.UUID | None
    ) -> AsyncIterator[FeedEntry | KeepAlive]:
        team_id = claims.principal.team_id
        keepalive = timedelta(seconds=self._policy.keepalive_seconds)
        quiet_since = self._clock.now()
        while (now := self._clock.now()) < claims.expires_at:
            entries = await self._queries.feed(
                team_id, after=position, job_id=job_id, limit=FEED_PAGE
            )
            for entry in entries:
                # A slow reader may still be on this page when the token expires.
                if self._clock.now() >= claims.expires_at:
                    return
                position = entry.position
                yield entry
            if entries:
                quiet_since = now
            elif now - quiet_since >= keepalive:
                quiet_since = now
                yield KeepAlive()
            # A long catch-up goes faster than a poll, but never without a pause.
            caught_up = len(entries) < FEED_PAGE
            await asyncio.sleep(self._policy.poll_seconds * (1 if caught_up else 0.1))

    def _count(self, user_id: uuid.UUID, change: int) -> None:
        self._open[user_id] += change
        if self._open[user_id] <= 0:
            del self._open[user_id]
        self._metrics.streams(self._open.total())
