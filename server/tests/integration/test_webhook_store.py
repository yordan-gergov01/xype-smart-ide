"""The webhooks' adapter meets the shared contract against Postgres (migrated, app role), plus
the CHECKs that only a database has (ADR-0068)."""

from collections.abc import AsyncIterator, Awaitable, Callable, Iterator

import pytest
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from support.contracts import webhooks as contract
from support.database import Database, alembic, app_sessions, postgres

from backend.dal.auth import SqlUserStore
from backend.dal.transactions import transaction
from backend.dal.webhooks import SqlWebhookStore
from common_lib.errors import InvalidValueError
from common_lib.models import Webhook, WebhookDelivery
from common_lib.webhooks import ChangeKind, TicketChange

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def database() -> Iterator[Database]:
    with postgres() as db:
        alembic(db, ("upgrade", "head"))
        yield db


@pytest.fixture
async def sessions(database: Database) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    async with app_sessions(database) as factory:
        yield factory


@pytest.fixture
def world(sessions: async_sessionmaker[AsyncSession]) -> contract.World:
    return contract.World(SqlWebhookStore(sessions), SqlUserStore(sessions))


@pytest.mark.parametrize("check", contract.CONTRACT, ids=lambda c: c.__name__)
async def test_store_contract(
    world: contract.World, check: Callable[[contract.World], Awaitable[None]]
) -> None:
    await check(world)


async def test_the_database_takes_every_kind_and_no_free_text(
    world: contract.World, sessions: async_sessionmaker[AsyncSession]
) -> None:
    """The last line of defence, past the service's own checks."""
    webhook = await world.webhook()
    for kind in ChangeKind:
        assert await world.add(webhook, kind.value, TicketChange("ABC-12", kind))
    with pytest.raises(InvalidValueError):
        await world.add(webhook, "title", TicketChange("Fix the login", ChangeKind.CHANGED))
    row = {"webhook_id": webhook, "issue": "ABC-12", "kind": "changed", "received_at": contract.NOW}
    for wrong in (
        {"delivery_hash": "a delivery's own id"},
        {"delivery_hash": "a" * 64, "kind": "x"},
    ):
        with pytest.raises(InvalidValueError):
            async with transaction(sessions) as session:
                await session.execute(insert(WebhookDelivery).values({**row, **wrong}))
    values = {"team_id": await world.team(), "source": "a site"}
    with pytest.raises(InvalidValueError):
        async with transaction(sessions) as session:
            await session.execute(insert(Webhook).values(values))
