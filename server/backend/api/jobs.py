"""The dashboard's reads and its live stream (ADR-0046, ADR-0047). Everything is limited
to the team in the access token; another team's job answers 404 like a missing one."""

import uuid
from collections.abc import AsyncIterator
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import StreamingResponse
from fastapi.sse import KEEPALIVE_COMMENT, format_sse_event

from backend.api.dependencies.auth import get_claims
from backend.api.dependencies.services import get_job_feed, get_run_service
from backend.api.evaluation_models import EvaluationResponse
from backend.api.job_models import (
    BoardResponse,
    CycleTimeResponse,
    HistoryPage,
    JobBody,
    JobsPage,
    SpendingResponse,
    StreamData,
)
from backend.services.runs import FeedItem, FeedStarted, JobFeed, KeepAlive, RunService
from common_lib.auth import AccessClaims
from common_lib.factory import Stage, Status
from common_lib.runs import JobFilter

router = APIRouter(prefix="/api/v1", tags=["jobs"])

type Caller = Annotated[AccessClaims, Depends(get_claims)]
type Runs = Annotated[RunService, Depends(get_run_service)]
type Limit = Annotated[int, Query(ge=1, le=100)]
# A ledger position as text: JavaScript numbers lose digits past 2^53.
_POSITION = r"^[0-9]{1,18}$"

STREAM_HEADERS = {
    "Cache-Control": "no-store",
    # The edge proxy would otherwise hold events back until its buffer fills.
    "X-Accel-Buffering": "no",
}


@router.get("/board", response_model=BoardResponse)
async def board(caller: Caller, runs: Runs, per_stage: Limit = 50) -> BoardResponse:
    """Open jobs by stage, and the position to follow the stream from."""
    return BoardResponse.of(await runs.board(caller.principal, per_stage=per_stage))


@router.get("/jobs", response_model=JobsPage)
async def jobs(
    caller: Caller,
    runs: Runs,
    *,
    stage: Stage | None = None,
    status: Status | None = None,
    after: uuid.UUID | None = None,
    limit: Limit = 50,
) -> JobsPage:
    """Jobs, newest first."""
    where = JobFilter(stage=stage, status=status)
    return JobsPage.of(
        await runs.jobs(caller.principal, where, after=after, limit=limit), limit=limit
    )


@router.get("/jobs/{job_id}", response_model=JobBody)
async def job(job_id: uuid.UUID, caller: Caller, runs: Runs) -> JobBody:
    return JobBody.of(await runs.job(caller.principal, job_id))


@router.get("/jobs/{job_id}/history", response_model=HistoryPage)
async def history(
    job_id: uuid.UUID,
    caller: Caller,
    runs: Runs,
    *,
    after: Annotated[str | None, Query(pattern=_POSITION)] = None,
    limit: Limit = 100,
) -> HistoryPage:
    """What happened to one job, oldest first."""
    position = None if after is None else int(after)
    entries = await runs.history(caller.principal, job_id, after=position, limit=limit)
    return HistoryPage.of(entries, limit=limit)


@router.get("/spending", response_model=SpendingResponse)
async def spending(
    caller: Caller,
    runs: Runs,
    first: Annotated[date | None, Query(alias="from")] = None,
    last: Annotated[date | None, Query(alias="to")] = None,
) -> SpendingResponse:
    """Estimated cost by model, stage and UTC day; the last 30 days unless asked."""
    window = runs.window(first, last)
    return SpendingResponse.of(window, await runs.spending(caller.principal, window))


@router.get("/cycle-time", response_model=CycleTimeResponse)
async def cycle_time(
    caller: Caller,
    runs: Runs,
    first: Annotated[date | None, Query(alias="from")] = None,
    last: Annotated[date | None, Query(alias="to")] = None,
) -> CycleTimeResponse:
    """How long the jobs merged in these UTC days took, and where the time went."""
    window = runs.window(first, last)
    return CycleTimeResponse.of(window, await runs.cycle_time(caller.principal, window))


@router.get("/evaluation", response_model=EvaluationResponse)
async def evaluation(
    caller: Caller,
    runs: Runs,
    first: Annotated[date | None, Query(alias="from")] = None,
    last: Annotated[date | None, Query(alias="to")] = None,
) -> EvaluationResponse:
    """How the agents, the checks and the reviews did in the jobs that ended in these days."""
    window = runs.window(first, last)
    return EvaluationResponse.of(window, await runs.evaluation(caller.principal, window))


@router.get("/stream")
async def stream(
    caller: Caller,
    feed: Annotated[JobFeed, Depends(get_job_feed)],
    job_id: uuid.UUID | None = None,
    last_event_id: Annotated[str | None, Header(pattern=_POSITION)] = None,
) -> StreamingResponse:
    """Server-sent events: the team's jobs, or one, as they change. The token goes in the
    `Authorization` header, never in the URL; the stream ends when it expires, and the
    client comes back with a new one and `Last-Event-ID`."""
    after = None if last_event_id is None else int(last_event_id)
    items = await feed.open(caller, after=after, job_id=job_id)
    return StreamingResponse(
        _server_sent(items), media_type="text/event-stream", headers=STREAM_HEADERS
    )


async def _server_sent(items: AsyncIterator[FeedItem]) -> AsyncIterator[bytes]:
    async for item in items:
        match item:
            case KeepAlive():
                yield KEEPALIVE_COMMENT
            case FeedStarted():
                yield format_sse_event(event="ready", id=str(item.position), data_str="{}")
            case _:
                data = StreamData.of(item).model_dump_json()
                yield format_sse_event(event="job", id=str(item.position), data_str=data)
