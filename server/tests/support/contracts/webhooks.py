"""The contract of the webhooks' store: the fake (unit) and the Postgres adapter (integration)
both run it (ADR-0068)."""

import asyncio
import hashlib
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from backend.services.auth import UserStore
from backend.services.webhooks import WebhookStore
from common_lib.webhooks import ChangeKind, LatestChange, TicketChange, WebhookSource

NOW = datetime(2027, 1, 1, 9, 0, tzinfo=UTC)
CHANGED = TicketChange("ABC-12", ChangeKind.CHANGED)


@dataclass(frozen=True)
class World:
    store: WebhookStore
    users: UserStore

    async def team(self) -> uuid.UUID:
        return await self.users.create_team(f"team-{uuid.uuid4().hex}")

    async def webhook(self, team_id: uuid.UUID | None = None) -> uuid.UUID:
        return await self.store.create(team_id or await self.team(), WebhookSource.JIRA)

    async def add(
        self,
        webhook_id: uuid.UUID,
        name: str = "1",
        change: TicketChange = CHANGED,
        at: datetime = NOW,
    ) -> bool | None:
        return await self.store.add(
            webhook_id,
            change,
            delivery_hash=hashlib.sha256(name.encode()).hexdigest(),
            at=at,
            keep_after=at - timedelta(days=30),
        )

    async def latest(
        self, team_id: uuid.UUID, keys: Sequence[str], at: datetime = NOW
    ) -> Sequence[LatestChange]:
        return await self.store.latest(team_id, keys, keep_after=at - timedelta(days=30))


async def assert_a_delivery_is_stored_once_per_webhook(world: World) -> None:
    team = await world.team()
    first, second = await world.webhook(team), await world.webhook(team)
    assert [await world.add(first) for _ in range(3)] == [True, False, False]
    assert await world.add(second)


async def assert_the_same_delivery_at_once_is_stored_once(world: World) -> None:
    webhook = await world.webhook()
    answers = await asyncio.gather(*(world.add(webhook) for _ in range(10)))
    assert sorted(map(bool, answers)) == [False] * 9 + [True]


async def assert_the_newest_change_of_each_ticket_is_told(world: World) -> None:
    team = await world.team()
    first, second = await world.webhook(team), await world.webhook(team)
    await world.add(first, "1")
    await world.add(first, "2", TicketChange("ABC-13", ChangeKind.DELETED))
    (before,) = await world.latest(team, ["ABC-12"])
    await world.add(second, "3", TicketChange("ABC-12", ChangeKind.CLOSED))
    latest = {one.key: one for one in await world.latest(team, ["ABC-12", "ABC-99"])}
    assert latest.keys() == {"ABC-12"}
    assert latest["ABC-12"].kind is ChangeKind.CLOSED
    assert latest["ABC-12"].number > before.number


async def assert_another_team_learns_nothing(world: World) -> None:
    await world.add(await world.webhook())
    assert list(await world.latest(await world.team(), ["ABC-12"])) == []


async def assert_only_an_active_webhook_brings_anything(world: World) -> None:
    team = await world.team()
    webhook = await world.webhook(team)
    assert await world.store.disable(webhook)
    assert await world.add(webhook) is None
    assert await world.add(uuid.uuid4()) is None
    assert not await world.store.disable(uuid.uuid4())
    assert list(await world.latest(team, ["ABC-12"])) == []


async def assert_disabling_deletes_what_a_webhook_brought(world: World) -> None:
    team = await world.team()
    webhook, other = await world.webhook(team), await world.webhook(team)
    await world.add(webhook)
    await world.add(other, "9", TicketChange("ABC-9", ChangeKind.CHANGED))
    await world.store.disable(webhook)
    assert [one.key for one in await world.latest(team, ["ABC-9", "ABC-12"])] == ["ABC-9"]


async def assert_old_deliveries_of_every_webhook_are_deleted(world: World) -> None:
    team = await world.team()
    silent, other = await world.webhook(team), await world.webhook(team)
    await world.add(silent)
    month = NOW + timedelta(days=31)
    await world.add(other, "2", TicketChange("ABC-13", ChangeKind.CHANGED), month)
    # Asked as if no time had passed: it is gone, not only hidden.
    assert [one.key for one in await world.latest(team, ["ABC-12", "ABC-13"])] == ["ABC-13"]


async def assert_a_question_deletes_old_deliveries_too(world: World) -> None:
    team = await world.team()
    await world.add(await world.webhook(team))
    assert list(await world.latest(team, ["ABC-12"], NOW + timedelta(days=31))) == []
    assert list(await world.latest(team, ["ABC-12"])) == []


CONTRACT = (
    assert_a_delivery_is_stored_once_per_webhook,
    assert_the_same_delivery_at_once_is_stored_once,
    assert_the_newest_change_of_each_ticket_is_told,
    assert_another_team_learns_nothing,
    assert_only_an_active_webhook_brings_anything,
    assert_disabling_deletes_what_a_webhook_brought,
    assert_old_deliveries_of_every_webhook_are_deleted,
    assert_a_question_deletes_old_deliveries_too,
)
