"""What a tracker tells the hub about its tickets (ADR-0068): that one changed, and no more."""

import uuid
from dataclasses import dataclass, field
from enum import StrEnum

from common_lib.errors import XypeError


class WebhookSource(StrEnum):
    JIRA = "jira"


class ChangeKind(StrEnum):
    CHANGED = "changed"
    CLOSED = "closed"
    DELETED = "deleted"


class WebhookRefusedError(XypeError):
    """An unknown or disabled webhook, or a wrong signature: one error for all of them."""

    def __init__(self) -> None:
        super().__init__("webhook refused")


class InvalidDeliveryError(XypeError):
    """Signed, but not in the form the source documents. The message repeats no input."""

    def __init__(self) -> None:
        super().__init__("invalid delivery")


class UnknownWebhookError(XypeError):
    """An admin named a webhook that is not there."""


@dataclass(frozen=True, slots=True)
class TicketChange:
    """A ticket's key, never its title, text, people or site."""

    key: str
    kind: ChangeKind


@dataclass(frozen=True, slots=True)
class LatestChange:
    """The newest change of a ticket. `number` grows with each: another number, another change."""

    key: str
    kind: ChangeKind
    number: int


@dataclass(frozen=True, slots=True)
class NewWebhook:
    """Made by an admin; the secret is derived, shown once and never stored."""

    webhook_id: uuid.UUID
    secret: str = field(repr=False)
