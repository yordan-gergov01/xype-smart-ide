"""The Alembic history builds the schema the models describe, with the role split of
deploy/docker/postgres/initdb: the owner migrates, the app role only reads and writes.

Sync tests on purpose: Alembic's env.py runs its own event loop.
"""

import asyncio
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import URL, Connection, text
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.ext.asyncio import create_async_engine
from support.database import ROLES, Database, alembic, postgres
from support.tls import ca_file

from common_lib.models import Base
from common_lib.tls import client_context

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def database() -> Iterator[Database]:
    with postgres() as db:
        yield db


def _url(database: Database, user: str, password: str) -> URL:
    return database.url(user, password)


def _alembic(database: Database, *commands: tuple[str, str]) -> None:
    alembic(database, *commands)


def _with_connection(url: URL, action: Any) -> Any:  # reason: any sync callback
    async def run() -> Any:  # reason: returns the callback's result
        engine = create_async_engine(url, connect_args={"ssl": client_context(ca_file())})
        try:
            async with engine.connect() as connection:
                result = await connection.run_sync(action)
                await connection.commit()
                return result
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _diff(connection: Connection) -> list[Any]:
    return list(compare_metadata(MigrationContext.configure(connection), Base.metadata))


def test_upgrade_builds_exactly_the_model_schema(database: Database) -> None:
    _alembic(database, ("upgrade", "head"))
    owner = _url(database, ROLES["POSTGRES_OWNER_USER"], ROLES["POSTGRES_OWNER_PASSWORD"])
    assert _with_connection(owner, _diff) == []


def test_app_role_reads_and_writes_rows_but_cannot_change_the_schema(
    database: Database,
) -> None:
    _alembic(database, ("upgrade", "head"))
    app = _url(database, ROLES["POSTGRES_APP_USER"], ROLES["POSTGRES_APP_PASSWORD"])

    def write_and_read(connection: Connection) -> int:
        team = connection.execute(
            text("INSERT INTO teams (name) VALUES (gen_random_uuid()::text) RETURNING id")
        ).scalar_one()
        connection.execute(
            text(
                "INSERT INTO users (team_id, email, display_name, client_id, client_secret_hash)"
                " VALUES (:t, gen_random_uuid()::text, 'u', gen_random_uuid()::text, 'h')"
            ),
            {"t": team},
        )
        return int(connection.execute(text("SELECT count(*) FROM users")).scalar_one())

    assert _with_connection(app, write_and_read) >= 1
    for ddl in (
        "CREATE TABLE intruder (id int)",
        "CREATE SCHEMA intruder",
        "DROP TABLE teams",
        "TRUNCATE teams",
        "CREATE TRIGGER t BEFORE INSERT ON teams FOR EACH ROW EXECUTE FUNCTION now()",
        "UPDATE migrations.alembic_version SET version_num = 'x'",
        "SELECT * FROM migrations.alembic_version",
    ):
        with pytest.raises(ProgrammingError, match=r"permission denied|must be owner"):
            _with_connection(app, lambda c, sql=ddl: c.execute(text(sql)))


def test_checks_reject_a_plaintext_token(database: Database) -> None:
    _alembic(database, ("upgrade", "head"))
    app = _url(database, ROLES["POSTGRES_APP_USER"], ROLES["POSTGRES_APP_PASSWORD"])

    def insert(token_hash: str) -> Callable[[Connection], Any]:
        def run(connection: Connection) -> Any:  # reason: any statement result
            team = connection.execute(
                text("INSERT INTO teams (name) VALUES (gen_random_uuid()::text) RETURNING id")
            ).scalar_one()
            user = connection.execute(
                text(
                    "INSERT INTO users (team_id, email, display_name, client_id,"
                    " client_secret_hash) VALUES (:t, gen_random_uuid()::text, 'u',"
                    " gen_random_uuid()::text, 'h') RETURNING id"
                ),
                {"t": team},
            ).scalar_one()
            return connection.execute(
                text(
                    "INSERT INTO refresh_tokens (user_id, token_hash, family_id,"
                    " family_expires_at, expires_at) VALUES (:u, :h, gen_random_uuid(),"
                    " now(), now())"
                ),
                {"u": user, "h": token_hash},
            )

        return run

    with pytest.raises(IntegrityError, match="violates check constraint"):
        _with_connection(app, insert("xrt_" + "A" * 60))
    _with_connection(app, insert("a" * 64))


def test_downgrade_and_upgrade_again(database: Database) -> None:
    _alembic(database, ("downgrade", "base"), ("upgrade", "head"))
    owner = _url(database, ROLES["POSTGRES_OWNER_USER"], ROLES["POSTGRES_OWNER_PASSWORD"])
    assert _with_connection(owner, _diff) == []
