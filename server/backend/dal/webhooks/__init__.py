"""Webhooks and what they brought, in Postgres (ADR-0068)."""

from backend.dal.webhooks.store import SqlWebhookStore

__all__ = ["SqlWebhookStore"]
