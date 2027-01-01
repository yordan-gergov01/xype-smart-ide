"""Admin CLI for client credentials (ADR-0014) and webhooks (ADR-0068): a composition root
like `backend.main`, run inside the backend container.

    docker compose ... exec backend python -m backend.admin_cli create-team "Web"
    docker compose ... exec backend python -m backend.admin_cli create-client \\
        --team "Web" --email dev@example.com --name "Dev One"
    docker compose ... exec backend python -m backend.admin_cli disable-client xc_0123abcd...
    docker compose ... exec backend python -m backend.admin_cli rotate-secret xc_0123abcd...
    docker compose ... exec backend python -m backend.admin_cli create-webhook --team "Web"
    docker compose ... exec backend python -m backend.admin_cli disable-webhook 1b4e28ba-...
    python tools/server_tool.py python -m backend.admin_cli new-key auth-2026-11

A secret is printed once, to this terminal only; it is never logged or stored.
`new-key` prints a fresh `<id>:<base64url>` value for AUTH_SIGNING_KEY_* or AUTH_PEPPER_*
and needs no settings.
"""

import argparse
import asyncio
import sys
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from backend.core.auth import auth_dependencies, client_admin, peppers
from backend.core.connections import create_database, create_redis_client
from backend.core.settings import BackendSettings
from backend.dal.webhooks import SqlWebhookStore
from backend.services.auth import ClientAdmin, NewClient, Role
from backend.services.webhooks import WebhookAdmin
from common_lib.clock import SystemClock
from common_lib.errors import XypeError
from common_lib.logging_config import configure_logging
from common_lib.settings import load_settings, new_keyed_secret
from common_lib.webhooks import WebhookSource


@dataclass(frozen=True, slots=True)
class Admins:
    clients: ClientAdmin
    webhooks: WebhookAdmin


type Command = Callable[[Admins, argparse.Namespace], Awaitable[str]]


def _show(client: NewClient) -> str:
    return (
        f"client_id:     {client.client_id}\n"
        f"client_secret: {client.client_secret}\n"
        "Shown once. Hand it to the developer over a private channel."
    )


async def _create_team(admins: Admins, args: argparse.Namespace) -> str:
    return f"team_id: {await admins.clients.create_team(args.name)}"


async def _create_client(admins: Admins, args: argparse.Namespace) -> str:
    role: Role = "admin" if args.admin else "developer"
    client = await admins.clients.create_client(
        team=args.team, email=args.email, display_name=args.name, role=role
    )
    return _show(client)


async def _disable_client(admins: Admins, args: argparse.Namespace) -> str:
    return f"disabled user {await admins.clients.disable_client(args.client_id)}"


async def _rotate_secret(admins: Admins, args: argparse.Namespace) -> str:
    return _show(await admins.clients.rotate_secret(args.client_id))


async def _create_webhook(admins: Admins, args: argparse.Namespace) -> str:
    team_id = await admins.clients.find_team(args.team)
    made = await admins.webhooks.create(team_id, WebhookSource.JIRA)
    return (
        f"webhook_id: {made.webhook_id}\n"
        f"path:       /api/v1/webhooks/jira/{made.webhook_id}\n"
        f"secret:     {made.secret}\n"
        "Shown once. Type the hub's address with this path, and the secret, into Jira."
    )


async def _disable_webhook(admins: Admins, args: argparse.Namespace) -> str:
    await admins.webhooks.disable(args.webhook_id)
    return f"disabled webhook {args.webhook_id}"


COMMANDS: dict[str, Command] = {
    "create-team": _create_team,
    "create-client": _create_client,
    "disable-client": _disable_client,
    "rotate-secret": _rotate_secret,
    "create-webhook": _create_webhook,
    "disable-webhook": _disable_webhook,
}


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="backend.admin_cli", description="Clients and webhooks")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("create-team").add_argument("name")
    client = commands.add_parser("create-client")
    client.add_argument("--team", required=True)
    client.add_argument("--email", required=True)
    client.add_argument("--name", required=True)
    client.add_argument("--admin", action="store_true")
    commands.add_parser("disable-client").add_argument("client_id")
    commands.add_parser("rotate-secret").add_argument("client_id")
    commands.add_parser("create-webhook").add_argument("--team", required=True)
    commands.add_parser("disable-webhook").add_argument("webhook_id", type=uuid.UUID)
    commands.add_parser("new-key").add_argument("key_id")
    return parser


async def _run(command: Command, args: argparse.Namespace) -> str:
    settings = load_settings(BackendSettings)
    # INFO: the admin actions are logged (ids only) as an audit trail.
    configure_logging(service="admin-cli", level="INFO", log_format=settings.log_format)
    database, redis = create_database(settings), create_redis_client(settings)
    try:
        deps = auth_dependencies(settings, database, redis)
        webhooks = SqlWebhookStore(database.write_sessions)
        admins = Admins(
            client_admin(settings, deps, SystemClock()),
            WebhookAdmin(webhooks, peppers=peppers(settings)),
        )
        return await command(admins, args)
    finally:
        await database.dispose()
        await redis.aclose()


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.command == "new-key":
            output = new_keyed_secret(args.key_id)
        else:
            output = asyncio.run(_run(COMMANDS[args.command], args))
    except (XypeError, ValueError) as exc:  # fixed messages only, never a value
        print(f"error: {exc}", file=sys.stderr)  # noqa: T201 - CLI output
        return 1
    print(output)  # noqa: T201 - CLI output
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
