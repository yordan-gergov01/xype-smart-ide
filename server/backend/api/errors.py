"""Domain errors to HTTP responses. Every body is a fixed code: no request content,
exception message or rejected value is ever sent back (rule 08).

FastAPI's default 422 body repeats the rejected input, which for `/auth/token` would
be the client secret; it is replaced here for every route.
"""

import math

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from common_lib.auth import InvalidCredentialsError, InvalidTokenError, RateLimitedError
from common_lib.errors import DependencyUnavailableError, InvalidValueError
from common_lib.runs import InvalidRunRequestError, JobNotFoundError
from common_lib.webhooks import InvalidDeliveryError, WebhookRefusedError

NO_STORE = {"Cache-Control": "no-store"}


class BodyTooLargeError(HTTPException):
    """Raised while a body is read. An `HTTPException`, because FastAPI turns any other
    exception at that point into its own 400."""

    def __init__(self) -> None:
        super().__init__(status.HTTP_413_CONTENT_TOO_LARGE)


def error(code: str, status_code: int, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse({"error": code}, status_code=status_code, headers=headers)


async def _invalid_request(_: Request, __: Exception) -> JSONResponse:
    return error("invalid_request", status.HTTP_422_UNPROCESSABLE_CONTENT)


async def _invalid_credentials(_: Request, __: Exception) -> JSONResponse:
    headers = {"WWW-Authenticate": 'Bearer error="invalid_client"', **NO_STORE}
    return error("invalid_credentials", status.HTTP_401_UNAUTHORIZED, headers)


async def _invalid_token(_: Request, __: Exception) -> JSONResponse:
    headers = {"WWW-Authenticate": 'Bearer error="invalid_token"', **NO_STORE}
    return error("invalid_token", status.HTTP_401_UNAUTHORIZED, headers)


async def _webhook_refused(_: Request, __: Exception) -> JSONResponse:
    return error("webhook_refused", status.HTTP_401_UNAUTHORIZED)


async def _rate_limited(_: Request, exc: Exception) -> JSONResponse:
    retry_after = exc.retry_after_seconds if isinstance(exc, RateLimitedError) else 1.0
    headers = {"Retry-After": str(max(1, math.ceil(retry_after)))}
    return error("rate_limited", status.HTTP_429_TOO_MANY_REQUESTS, headers)


async def _unavailable(_: Request, __: Exception) -> JSONResponse:
    # Fail closed: without its stores the gateway refuses, it never lets a request through.
    return error("unavailable", status.HTTP_503_SERVICE_UNAVAILABLE)


async def _not_found(_: Request, __: Exception) -> JSONResponse:
    return error("not_found", status.HTTP_404_NOT_FOUND)


async def _body_too_large(_: Request, __: Exception) -> JSONResponse:
    return error("body_too_large", status.HTTP_413_CONTENT_TOO_LARGE)


def register_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(BodyTooLargeError, _body_too_large)
    app.add_exception_handler(JobNotFoundError, _not_found)
    app.add_exception_handler(InvalidRunRequestError, _invalid_request)
    # A store refused a value the API let through: the caller's data, not our failure.
    app.add_exception_handler(InvalidValueError, _invalid_request)
    app.add_exception_handler(RequestValidationError, _invalid_request)
    app.add_exception_handler(InvalidDeliveryError, _invalid_request)
    app.add_exception_handler(WebhookRefusedError, _webhook_refused)
    app.add_exception_handler(InvalidCredentialsError, _invalid_credentials)
    app.add_exception_handler(InvalidTokenError, _invalid_token)
    app.add_exception_handler(RateLimitedError, _rate_limited)
    app.add_exception_handler(DependencyUnavailableError, _unavailable)
