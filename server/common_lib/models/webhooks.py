"""Webhooks of trackers, and which tickets they said had changed (ADR-0068). Of a ticket only
its key is kept, and a delivery only for a month."""

import uuid
from datetime import datetime

from sqlalchemy import (
    CHAR,
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Identity,
    Index,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from common_lib.factory import JIRA_KEY_PATTERN
from common_lib.models.base import Base, created_at, hmac_checks, uuid_pk
from common_lib.models.runs import one_of
from common_lib.webhooks import ChangeKind, WebhookSource


class Webhook(Base):
    """Its secret is derived from its id and the hub's pepper, and stands nowhere."""

    __tablename__ = "webhooks"
    __table_args__ = (one_of("source", WebhookSource), Index("idx_webhooks_team", "team_id"))

    id: Mapped[uuid_pk]
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teams.id"))
    source: Mapped[str]
    is_active: Mapped[bool] = mapped_column(server_default=text("true"))
    created_at: Mapped[created_at]


class WebhookDelivery(Base):
    __tablename__ = "webhook_deliveries"
    __table_args__ = (
        UniqueConstraint("webhook_id", "delivery_hash"),
        *hmac_checks("delivery_hash"),
        CheckConstraint(f"issue ~ '{JIRA_KEY_PATTERN}'", name="issue"),
        one_of("kind", ChangeKind),
        Index("idx_webhook_deliveries_issue", "webhook_id", "issue", "position"),
        Index("idx_webhook_deliveries_received", "received_at"),
    )

    position: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    webhook_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("webhooks.id"))
    # SHA-256 of the id the source gave the delivery; the same on every retry.
    delivery_hash: Mapped[str] = mapped_column(CHAR(64))
    issue: Mapped[str]
    kind: Mapped[str]
    received_at: Mapped[datetime]
