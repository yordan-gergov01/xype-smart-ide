"""`WebhookStore` in Postgres."""

import uuid
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import delete, insert, select, update
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from backend.dal.transactions import transaction
from common_lib.models import Webhook, WebhookDelivery
from common_lib.webhooks import ChangeKind, LatestChange, TicketChange, WebhookSource


async def _delete_old(session: AsyncSession, keep_after: datetime) -> None:
    """Of every webhook: one that fell silent would keep its own forever. Rows that somebody
    else is deleting right now are left to them."""
    old = (
        select(WebhookDelivery.position)
        .where(WebhookDelivery.received_at < keep_after)
        .with_for_update(skip_locked=True)
    )
    await session.execute(delete(WebhookDelivery).where(WebhookDelivery.position.in_(old)))


class SqlWebhookStore:
    def __init__(self, sessions: async_sessionmaker[AsyncSession]) -> None:
        self._sessions = sessions

    async def create(self, team_id: uuid.UUID, source: WebhookSource) -> uuid.UUID:
        async with transaction(self._sessions) as session:
            made = await session.execute(
                insert(Webhook).values(team_id=team_id, source=source).returning(Webhook.id)
            )
            return made.scalar_one()

    async def disable(self, webhook_id: uuid.UUID) -> bool:
        async with transaction(self._sessions) as session:
            found = await session.execute(
                update(Webhook)
                .where(Webhook.id == webhook_id)
                .values(is_active=False)
                .returning(Webhook.id)
            )
            await session.execute(
                delete(WebhookDelivery).where(WebhookDelivery.webhook_id == webhook_id)
            )
            return found.scalar_one_or_none() is not None

    async def add(
        self,
        webhook_id: uuid.UUID,
        change: TicketChange,
        *,
        delivery_hash: str,
        at: datetime,
        keep_after: datetime,
    ) -> bool | None:
        async with transaction(self._sessions) as session:
            # Held until the commit: nothing is added behind the back of `disable`.
            active = await session.scalar(
                select(Webhook.id)
                .where(Webhook.id == webhook_id, Webhook.is_active)
                .with_for_update(read=True)
            )
            if active is None:
                return None
            await _delete_old(session, keep_after)
            added = await session.execute(
                upsert(WebhookDelivery)
                .values(
                    webhook_id=webhook_id,
                    delivery_hash=delivery_hash,
                    issue=change.key,
                    kind=change.kind,
                    received_at=at,
                )
                .on_conflict_do_nothing()
                .returning(WebhookDelivery.position)
            )
            return added.scalar_one_or_none() is not None

    async def latest(
        self, team_id: uuid.UUID, keys: Sequence[str], *, keep_after: datetime
    ) -> Sequence[LatestChange]:
        async with transaction(self._sessions) as session:
            await _delete_old(session, keep_after)
            rows = await session.execute(
                select(WebhookDelivery.issue, WebhookDelivery.kind, WebhookDelivery.position)
                .join(Webhook, Webhook.id == WebhookDelivery.webhook_id)
                .where(Webhook.team_id == team_id, WebhookDelivery.issue.in_(list(keys)))
                .ext(distinct_on(WebhookDelivery.issue))
                .order_by(WebhookDelivery.issue, WebhookDelivery.position.desc())
            )
            return [LatestChange(row.issue, ChangeKind(row.kind), row.position) for row in rows]
