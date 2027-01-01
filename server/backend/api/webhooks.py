"""Trackers tell the hub that a ticket changed, and spines ask which did (ADR-0068). The
contract is in docs/interfaces.md."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, StringConstraints

from backend.api.dependencies.auth import get_claims
from backend.api.dependencies.services import get_webhook_service
from backend.services.webhooks import Delivery, WebhookService
from common_lib.auth import AccessClaims
from common_lib.factory import JIRA_KEY_PATTERN
from common_lib.webhooks import ChangeKind

router = APIRouter(prefix="/api/v1", tags=["webhooks"])

type Webhooks = Annotated[WebhookService, Depends(get_webhook_service)]
type TicketKey = Annotated[str, StringConstraints(pattern=JIRA_KEY_PATTERN)]


class TakenResponse(BaseModel):
    stored: bool


class ChangeBody(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    key: str
    kind: ChangeKind
    number: int


class ChangesResponse(BaseModel):
    changes: list[ChangeBody]


@router.post("/webhooks/jira/{webhook}", response_model=TakenResponse)
async def take_jira(webhook: str, request: Request, webhooks: Webhooks) -> TakenResponse:
    """The signature covers the bytes as they came: nothing may parse the body before."""
    delivery = Delivery(
        webhook=webhook,
        signature=request.headers.get("x-hub-signature", ""),
        identifier=request.headers.get("x-atlassian-webhook-identifier", ""),
        body=await request.body(),
    )
    return TakenResponse(stored=await webhooks.take_jira(delivery))


@router.get("/tickets/changes", response_model=ChangesResponse)
async def changes(
    caller: Annotated[AccessClaims, Depends(get_claims)],
    webhooks: Webhooks,
    key: Annotated[list[TicketKey], Query(min_length=1, max_length=50)],
) -> ChangesResponse:
    """The newest change of each of these tickets that a webhook told of."""
    latest = await webhooks.latest(caller.principal, key)
    return ChangesResponse(changes=[ChangeBody.model_validate(one) for one in latest])
