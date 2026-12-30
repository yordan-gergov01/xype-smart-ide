"""The reports on how agents and the system did, and the jobs behind each number
(docs/interfaces.md). Limited to the team in the access token, as every read is."""

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from backend.api.dependencies.auth import get_claims
from backend.api.dependencies.services import get_run_service
from backend.api.evaluation_models import EvaluationResponse
from backend.api.job_models import JobsPage
from backend.api.system_models import SystemResponse
from backend.services.runs import RunService
from common_lib.auth import AccessClaims
from common_lib.evaluation import Behind, Ending, EvaluationFilter, Measure
from common_lib.factory import MODEL_PATTERN, REPOSITORY_PATTERN, AgentName, Stage
from common_lib.runs import InvalidRunRequestError, Window
from common_lib.system import SystemSign

router = APIRouter(prefix="/api/v1", tags=["reports"])

type Caller = Annotated[AccessClaims, Depends(get_claims)]
type Runs = Annotated[RunService, Depends(get_run_service)]
type Limit = Annotated[int, Query(ge=1, le=100)]
type Repository = Annotated[str | None, Query(pattern=REPOSITORY_PATTERN)]


def _window(
    runs: Runs,
    first: Annotated[date | None, Query(alias="from")] = None,
    last: Annotated[date | None, Query(alias="to")] = None,
) -> Window:
    return runs.window(first, last)


def _filter(
    repository: Repository = None,
    ending: Ending | None = None,
    agent: AgentName | None = None,
    model: Annotated[str | None, Query(pattern=MODEL_PATTERN)] = None,
    stage: Stage | None = None,
) -> EvaluationFilter:
    return EvaluationFilter(repository, ending, agent, model, stage)


def _behind(measure: Measure | None = None, hit: bool | None = None) -> Behind | None:
    if (measure is None) != (hit is None):
        raise InvalidRunRequestError("`measure` and `hit` go together")
    return None if measure is None or hit is None else Behind(measure, hit)


type Days = Annotated[Window, Depends(_window)]
type Filter = Annotated[EvaluationFilter, Depends(_filter)]


@router.get("/evaluation", response_model=EvaluationResponse)
async def evaluation(caller: Caller, runs: Runs, days: Days, where: Filter) -> EvaluationResponse:
    """How the agents, the checks and the reviews did in the jobs that ended in these days."""
    return EvaluationResponse.of(days, await runs.evaluation(caller.principal, days, where))


@router.get("/evaluation/jobs", response_model=JobsPage)
async def evaluated(
    caller: Caller,
    runs: Runs,
    days: Days,
    where: Filter,
    behind: Annotated[Behind | None, Depends(_behind)],
    *,
    after: uuid.UUID | None = None,
    limit: Limit = 50,
) -> JobsPage:
    """The jobs the evaluation counts, or those behind one of its numbers; newest first."""
    jobs = await runs.evaluated(caller.principal, days, where, behind, after=after, limit=limit)
    return JobsPage.of(jobs, limit=limit)


@router.get("/system", response_model=SystemResponse)
async def system(
    caller: Caller, runs: Runs, days: Days, repository: Repository = None
) -> SystemResponse:
    """What went on around the agents in these days, and which jobs are open now."""
    return SystemResponse.of(days, await runs.system(caller.principal, days, repository))


@router.get("/system/jobs", response_model=JobsPage)
async def showing(
    caller: Caller,
    runs: Runs,
    days: Days,
    sign: SystemSign,
    *,
    repository: Repository = None,
    after: uuid.UUID | None = None,
    limit: Limit = 50,
) -> JobsPage:
    """The jobs that showed one of the system's signs in these days; newest first."""
    jobs = await runs.showing(
        caller.principal, days, sign, repository=repository, after=after, limit=limit
    )
    return JobsPage.of(jobs, limit=limit)
