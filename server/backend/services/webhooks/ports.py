"""The seam of the webhooks' store (ADR-0068). The adapter lives in `backend.dal.webhooks`; the
fake and the shared contract suite in tests/support."""

import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Protocol

from common_lib.webhooks import LatestChange, TicketChange, WebhookSource


class WebhookStore(Protocol):
    """Raises `DependencyUnavailableError` when unreachable."""

    async def create(self, team_id: uuid.UUID, source: WebhookSource) -> uuid.UUID: ...

    async def disable(self, webhook_id: uuid.UUID) -> bool:
        """Deletes what it brought, too. False when there is none with this id."""
        ...

    async def add(
        self,
        webhook_id: uuid.UUID,
        change: TicketChange,
        *,
        delivery_hash: str,
        at: datetime,
        keep_after: datetime,
    ) -> bool | None:
        """True when stored, False when this delivery is known already, and None when no such
        webhook is active. What any webhook brought before `keep_after` is deleted."""
        ...

    async def latest(
        self, team_id: uuid.UUID, keys: Sequence[str], *, keep_after: datetime
    ) -> Sequence[LatestChange]:
        """The newest change of each of these tickets that has one. Deletes as `add` does, so
        that nothing stays only because its webhook fell silent."""
        ...
