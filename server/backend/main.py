"""Composition root of the backend: `uvicorn backend.main:create_app --factory`.

The only place where adapters are built and wired (ADR-0009). Nothing connects at
startup; readiness reports which dependency is missing.
"""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import AbstractAsyncContextManager, AsyncExitStack, asynccontextmanager
from typing import Any

import structlog
from fastapi import FastAPI
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.trace import Tracer
from prometheus_client import CollectorRegistry
from redis.asyncio import Redis

from backend.api.auth import router as auth_router
from backend.api.errors import register_error_handlers
from backend.api.events import router as events_router
from backend.api.health import router as health_router
from backend.api.jobs import router as jobs_router
from backend.api.middleware import (
    BodyLimitMiddleware,
    HttpMetrics,
    RequestContextMiddleware,
    UnhandledErrorMiddleware,
)
from backend.api.reports import router as reports_router
from backend.api.webhooks import router as webhooks_router
from backend.core.auth import auth_dependencies, auth_service, peppers
from backend.core.connections import Database, create_database, create_redis_client
from backend.core.metrics import PrometheusFactoryMetrics
from backend.core.settings import BackendSettings
from backend.dal.health import DatabaseProbe, RedisProbe
from backend.dal.runs import SqlRunQueries, SqlRunStore
from backend.dal.webhooks import SqlWebhookStore
from backend.services.auth import AuthDependencies
from backend.services.health import DependencyProbe, HealthService
from backend.services.runs import FeedPolicy, JobFeed, RunDependencies, RunService
from backend.services.webhooks import WebhookService, WebhookStore
from common_lib.clock import Clock, SystemClock
from common_lib.logging_config import configure_logging
from common_lib.settings import load_settings
from common_lib.tracing import configure_tracing

SERVICE_NAME = "backend"

logger = structlog.get_logger(__name__)


def _default_probes(database: Database, redis: Redis) -> tuple[DependencyProbe, ...]:
    """The primary, the read replica when there is one, and Redis."""
    probes: list[DependencyProbe] = [DatabaseProbe(database.write_engine)]
    if database.read_engine is not database.write_engine:
        probes.append(DatabaseProbe(database.read_engine, name="database_read"))
    return (*probes, RedisProbe(redis))


def _observability(settings: BackendSettings) -> TracerProvider:
    """Logs and traces first, so everything after them is observed."""
    configure_logging(
        service=SERVICE_NAME, level=settings.log_level, log_format=settings.log_format
    )
    return configure_tracing(
        service=SERVICE_NAME, otlp_endpoint=settings.otel_exporter_otlp_endpoint
    )


# No interactive docs and no published schema.
_NO_DOCS: dict[str, Any] = {  # reason: Any - unpacked into FastAPI's keyword arguments
    "docs_url": None,
    "redoc_url": None,
    "openapi_url": None,
}


def _run_dependencies(database: Database) -> RunDependencies:
    return RunDependencies(
        store=SqlRunStore(database.write_sessions), queries=SqlRunQueries(database.read_sessions)
    )


def create_app(
    settings: BackendSettings | None = None,
    *,
    probes: Sequence[DependencyProbe] | None = None,
    auth: AuthDependencies | None = None,
    runs: RunDependencies | None = None,
    webhooks: WebhookStore | None = None,
    feed_policy: FeedPolicy | None = None,
    clock: Clock | None = None,
) -> FastAPI:
    """Build the app. Settings come from the environment unless given; tests pass fakes."""
    settings = settings or load_settings(BackendSettings)
    tracer_provider = _observability(settings)
    database = create_database(settings)
    redis = create_redis_client(settings)
    if probes is None:
        probes = _default_probes(database, redis)
    clock = clock or SystemClock()
    auth = auth or auth_dependencies(settings, database, redis)
    registry, tracer = CollectorRegistry(), tracer_provider.get_tracer(SERVICE_NAME)
    lifespan = _lifespan(tracer_provider, (database.dispose, redis.aclose))
    app = FastAPI(title="XYPE hub", lifespan=lifespan, **_NO_DOCS)
    app.state.metrics_registry, app.state.tracer_provider = registry, tracer_provider
    app.state.health_service = HealthService(
        probes, timeout_seconds=settings.readiness_timeout_seconds
    )
    app.state.auth_service = auth_service(settings, auth, clock)
    runs, metrics = runs or _run_dependencies(database), PrometheusFactoryMetrics(registry)
    app.state.run_service = RunService(
        runs,
        limiter=auth.limiter,
        metrics=metrics,
        clock=clock,
        events_per_minute=settings.event_limit_per_minute,
    )
    app.state.job_feed = JobFeed(runs.queries, metrics=metrics, clock=clock, policy=feed_policy)
    app.state.webhook_service = WebhookService(
        webhooks or SqlWebhookStore(database.write_sessions),
        peppers=peppers(settings),
        limiter=auth.limiter,
        clock=clock,
    )
    _mount(app, tracer, HttpMetrics(registry), max_body_bytes=settings.max_body_bytes)
    return app


def _lifespan(
    tracer_provider: TracerProvider,
    closers: Sequence[Callable[[], Awaitable[object]]],
) -> Callable[[FastAPI], AbstractAsyncContextManager[None]]:
    """On shutdown the stores close, then the last spans are flushed."""

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        logger.info("backend.started")
        # Each step runs even if an earlier one fails (exit stack: last pushed, first run).
        async with AsyncExitStack() as stack:
            # The final span flush is a blocking network call: off the event loop.
            stack.push_async_callback(asyncio.to_thread, tracer_provider.shutdown)
            for close in closers:
                stack.push_async_callback(close)
            yield
        logger.info("backend.stopped")

    return lifespan


def _mount(app: FastAPI, tracer: Tracer, metrics: HttpMetrics, *, max_body_bytes: int) -> None:
    """Routes, error handlers and middleware."""
    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(events_router)
    app.include_router(jobs_router)
    app.include_router(reports_router)
    app.include_router(webhooks_router)
    register_error_handlers(app)
    # Starlette runs the last added middleware first, so this list is innermost first.
    app.add_middleware(BodyLimitMiddleware, max_bytes=max_body_bytes)
    app.add_middleware(UnhandledErrorMiddleware)
    app.add_middleware(RequestContextMiddleware, tracer=tracer, metrics=metrics)
