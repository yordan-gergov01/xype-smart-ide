"""Reads the little the hub keeps from a Jira Cloud webhook; the rest of the body is dropped."""

import re

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from common_lib.factory import JIRA_KEY_PATTERN
from common_lib.webhooks import ChangeKind, InvalidDeliveryError, TicketChange


class _Named(BaseModel):
    # A rejected value must not travel in an error.
    model_config = ConfigDict(extra="ignore", hide_input_in_errors=True)


class _Category(_Named):
    key: str = ""


class _Status(_Named):
    category: _Category | None = Field(default=None, alias="statusCategory")


class _Fields(_Named):
    status: _Status | None = None


class _Issue(_Named):
    key: str = ""
    fields: _Fields | None = None


class _Callback(_Named):
    event: str = Field(alias="webhookEvent")
    issue: _Issue | None = None


def _kind(event: str, fields: _Fields | None) -> ChangeKind:
    if event == "jira:issue_deleted":
        return ChangeKind.DELETED
    status = fields.status if fields else None
    category = status.category if status else None
    return ChangeKind.CLOSED if category and category.key == "done" else ChangeKind.CHANGED


def ticket_change(body: bytes) -> TicketChange | None:
    """None for an event about no ticket, such as a new version of a project."""
    try:
        callback = _Callback.model_validate_json(body)
    except ValidationError:
        raise InvalidDeliveryError from None
    issue = callback.issue
    if issue is None or re.fullmatch(JIRA_KEY_PATTERN, issue.key) is None:
        return None
    return TicketChange(issue.key, _kind(callback.event, issue.fields))
