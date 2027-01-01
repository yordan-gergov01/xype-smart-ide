"""The webhooks' store in memory (rule 03), and requests signed as Jira signs them. The shared
contract in support/contracts/webhooks.py holds the fake to the Postgres adapter's behaviour."""

import hashlib
import hmac
import itertools
import json
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime

from common_lib.errors import DependencyUnavailableError
from common_lib.webhooks import LatestChange, TicketChange, WebhookSource


@dataclass
class _Hook:
    team_id: uuid.UUID
    active: bool = True
    # By the delivery's hash: its number, when it came and what it said.
    taken: dict[str, tuple[int, datetime, TicketChange]] = field(default_factory=dict)


class FakeWebhookStore:
    """`down=True` simulates Postgres down; `asked` counts every call."""

    def __init__(self) -> None:
        self.down = False
        self.asked = 0
        self.hooks: dict[uuid.UUID, _Hook] = {}
        self._numbers = itertools.count(1)

    def _check(self) -> None:
        self.asked += 1
        if self.down:
            raise DependencyUnavailableError("database")

    async def create(self, team_id: uuid.UUID, source: WebhookSource) -> uuid.UUID:
        self._check()
        webhook_id = uuid.uuid4()
        self.hooks[webhook_id] = _Hook(team_id)
        return webhook_id

    async def disable(self, webhook_id: uuid.UUID) -> bool:
        self._check()
        hook = self.hooks.get(webhook_id)
        if hook is not None:
            hook.active = False
            hook.taken = {}
        return hook is not None

    async def add(
        self,
        webhook_id: uuid.UUID,
        change: TicketChange,
        *,
        delivery_hash: str,
        at: datetime,
        keep_after: datetime,
    ) -> bool | None:
        self._check()
        hook = self.hooks.get(webhook_id)
        if hook is None or not hook.active:
            return None
        self._delete_old(keep_after)
        if delivery_hash in hook.taken:
            return False
        hook.taken[delivery_hash] = (next(self._numbers), at, change)
        return True

    def _delete_old(self, keep_after: datetime) -> None:
        for hook in self.hooks.values():
            hook.taken = {name: one for name, one in hook.taken.items() if one[1] >= keep_after}

    async def latest(
        self, team_id: uuid.UUID, keys: Sequence[str], *, keep_after: datetime
    ) -> Sequence[LatestChange]:
        self._check()
        self._delete_old(keep_after)
        newest: dict[str, LatestChange] = {}
        for hook in self.hooks.values():
            if hook.team_id != team_id:
                continue
            for number, _, change in hook.taken.values():
                known = newest.get(change.key)
                if change.key in keys and (known is None or known.number < number):
                    newest[change.key] = LatestChange(change.key, change.kind, number)
        return list(newest.values())


def callback(
    key: str = "ABC-12", event: str = "jira:issue_updated", category: str = "new"
) -> bytes:
    """A webhook's body in the documented shape, with more in it than the hub may keep."""
    fields = {
        "summary": "SECRET-TITLE",
        "description": "SECRET-TEXT",
        "status": {"id": "3", "name": "Doing", "statusCategory": {"id": 2, "key": category}},
    }
    body = {
        "timestamp": 1798800000000,
        "webhookEvent": event,
        "user": {"accountId": "SECRET-ACCOUNT", "displayName": "SECRET-PERSON"},
        "issue": {
            "id": "10002",
            "self": "https://secret-site.atlassian.net/rest/api/2/issue/10002",
            "key": key,
            "fields": fields,
        },
        "changelog": {"items": [{"field": "summary", "toString": "SECRET-TITLE"}]},
    }
    return json.dumps(body).encode()


def signed(body: bytes, secret: str, identifier: str = "delivery-1") -> dict[str, str]:
    """The headers Jira Cloud sends with a body."""
    digest = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return {
        "content-type": "application/json",
        "x-hub-signature": f"sha256={digest}",
        "x-atlassian-webhook-identifier": identifier,
    }
