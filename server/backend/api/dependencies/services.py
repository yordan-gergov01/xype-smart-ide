"""FastAPI dependencies that hand routes their services.

Services are built once in the composition root (`backend.main`) and kept in the
app state; routes depend on these functions, and tests override them with fakes.
"""

from fastapi import Request

from backend.services.auth import AuthService
from backend.services.health import HealthService
from backend.services.runs import JobFeed, RunService
from backend.services.webhooks import WebhookService


def get_health_service(request: Request) -> HealthService:
    service: HealthService = request.app.state.health_service
    return service


def get_auth_service(request: Request) -> AuthService:
    service: AuthService = request.app.state.auth_service
    return service


def get_run_service(request: Request) -> RunService:
    service: RunService = request.app.state.run_service
    return service


def get_job_feed(request: Request) -> JobFeed:
    feed: JobFeed = request.app.state.job_feed
    return feed


def get_webhook_service(request: Request) -> WebhookService:
    service: WebhookService = request.app.state.webhook_service
    return service
