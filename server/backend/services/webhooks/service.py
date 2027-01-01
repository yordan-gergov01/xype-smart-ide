"""Takes in what trackers tell about tickets, and says which of a team's tickets changed."""

import hashlib
import hmac
import re
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

import structlog

from backend.services.auth import PepperRing, RateLimiter
from backend.services.webhooks.jira import ticket_change
from backend.services.webhooks.ports import WebhookStore
from common_lib.auth import Principal, RateLimitedError
from common_lib.clock import Clock
from common_lib.tuning import WEBHOOK_KEEP, WEBHOOKS_PER_MINUTE
from common_lib.webhooks import (
    InvalidDeliveryError,
    LatestChange,
    NewWebhook,
    UnknownWebhookError,
    WebhookRefusedError,
    WebhookSource,
)

logger = structlog.get_logger(__name__)

MINUTE = 60
MAX_IDENTIFIER = 200
_SIGNATURE = re.compile(r"sha256=([0-9a-f]{64})")


def _secrets(peppers: PepperRing, source: WebhookSource, webhook_id: uuid.UUID) -> list[str]:
    """What the source signs with, the current one first. Nobody but the hub can work it out,
    so a right signature also proves that the hub once made this webhook."""
    return peppers.derived(f"webhook:{source}:{webhook_id}")


@dataclass(frozen=True, slots=True)
class Delivery:
    """One request as it came; nothing in it is trusted yet."""

    webhook: str
    signature: str
    identifier: str
    body: bytes


class WebhookService:
    def __init__(
        self, store: WebhookStore, *, peppers: PepperRing, limiter: RateLimiter, clock: Clock
    ) -> None:
        self._store = store
        self._peppers = peppers
        self._limiter = limiter
        self._clock = clock

    async def take_jira(self, delivery: Delivery) -> bool:
        """Whether something new was stored. No store is asked before the signature is right."""
        webhook_id = self._signed_by(WebhookSource.JIRA, delivery)
        now = self._clock.now()
        decision = await self._limiter.acquire(
            f"webhook:{webhook_id}", limit=WEBHOOKS_PER_MINUTE, period_seconds=MINUTE, now=now
        )
        if not decision.allowed:
            raise RateLimitedError(decision.retry_after_seconds)
        if not 0 < len(delivery.identifier) <= MAX_IDENTIFIER:
            raise InvalidDeliveryError
        change = ticket_change(delivery.body)
        if change is None:
            return False
        stored = await self._store.add(
            webhook_id,
            change,
            # Its form is not documented; a digest has one form and lets no text in.
            delivery_hash=hashlib.sha256(delivery.identifier.encode()).hexdigest(),
            at=now,
            keep_after=now - WEBHOOK_KEEP,
        )
        if stored is None:
            raise WebhookRefusedError
        logger.info(
            "webhooks.delivery.taken",
            webhook_id=str(webhook_id),
            kind=change.kind.value,
            stored=stored,
        )
        return stored

    def _signed_by(self, source: WebhookSource, delivery: Delivery) -> uuid.UUID:
        """The webhook whose secret signed exactly this body."""
        found = _SIGNATURE.fullmatch(delivery.signature)
        try:
            webhook_id = uuid.UUID(delivery.webhook)
        except ValueError:
            raise WebhookRefusedError from None
        if found is None:
            raise WebhookRefusedError
        expected = [
            hmac.new(secret.encode(), delivery.body, hashlib.sha256).hexdigest()
            for secret in _secrets(self._peppers, source, webhook_id)
        ]
        if not any(hmac.compare_digest(found[1], one) for one in expected):
            raise WebhookRefusedError
        return webhook_id

    async def latest(self, caller: Principal, keys: Sequence[str]) -> Sequence[LatestChange]:
        keep_after = self._clock.now() - WEBHOOK_KEEP
        return await self._store.latest(caller.team_id, keys, keep_after=keep_after)


class WebhookAdmin:
    """Webhooks, managed by an admin with the CLI."""

    def __init__(self, store: WebhookStore, *, peppers: PepperRing) -> None:
        self._store = store
        self._peppers = peppers

    async def create(self, team_id: uuid.UUID, source: WebhookSource) -> NewWebhook:
        webhook_id = await self._store.create(team_id, source)
        logger.info("webhooks.webhook.created", webhook_id=str(webhook_id), team_id=str(team_id))
        return NewWebhook(webhook_id, _secrets(self._peppers, source, webhook_id)[0])

    async def disable(self, webhook_id: uuid.UUID) -> None:
        if not await self._store.disable(webhook_id):
            raise UnknownWebhookError("unknown webhook")
        logger.info("webhooks.webhook.disabled", webhook_id=str(webhook_id))
