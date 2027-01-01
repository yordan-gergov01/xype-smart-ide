"""The admin's commands, from the command line to the stores (fakes, no I/O)."""

import re
import uuid

import pytest
from support.auth import FakeUserStore
from support.backend import FakeAuth, make_settings
from support.webhooks import FakeWebhookStore

from backend import admin_cli
from backend.core.auth import peppers


@pytest.fixture
def auth(monkeypatch: pytest.MonkeyPatch) -> FakeAuth:
    settings = make_settings()
    auth = FakeAuth(settings)
    monkeypatch.setattr(admin_cli, "load_settings", lambda _kind: settings)
    monkeypatch.setattr(admin_cli, "auth_dependencies", lambda *_: auth.deps)
    # It would replace the logging of every later test.
    monkeypatch.setattr(admin_cli, "configure_logging", lambda **_: None)
    return auth


@pytest.fixture
def webhooks(auth: FakeAuth, monkeypatch: pytest.MonkeyPatch) -> FakeWebhookStore:
    store = FakeWebhookStore()
    monkeypatch.setattr(admin_cli, "SqlWebhookStore", lambda _sessions: store)
    return store


@pytest.fixture
def users(auth: FakeAuth) -> FakeUserStore:
    return auth.users


def _value(printed: str, name: str) -> str:
    found = re.search(rf"^{name}: +(\S+)$", printed, re.M)
    assert found is not None
    return found[1]


def _created(capsys: pytest.CaptureFixture[str], *more: str) -> tuple[str, str]:
    """The id and secret the command printed."""
    who = ["--team", "Web", "--email", "dev@example.com", "--name", "Dev One"]
    assert admin_cli.main(["create-client", *who, *more]) == 0
    printed = capsys.readouterr().out
    return _value(printed, "client_id"), _value(printed, "client_secret")


def test_a_team_and_its_client_are_created(
    auth: FakeAuth, users: FakeUserStore, capsys: pytest.CaptureFixture[str]
) -> None:
    assert admin_cli.main(["create-team", "Web"]) == 0
    assert f"team_id: {users.teams['Web']}\n" in capsys.readouterr().out
    client_id, printed = _created(capsys)
    user = users.users[client_id]
    assert (user.team_id, user.role) == (users.teams["Web"], "developer")
    assert user.email == "dev@example.com"
    # What is printed signs in, and only its hash is kept.
    assert peppers(auth.settings).secret_matches(printed.encode(), user.secret_hash)
    assert printed not in user.secret_hash


def test_only_the_flag_makes_an_admin(
    users: FakeUserStore, capsys: pytest.CaptureFixture[str]
) -> None:
    admin_cli.main(["create-team", "Web"])
    capsys.readouterr()
    client_id, _ = _created(capsys, "--admin")
    assert users.users[client_id].role == "admin"


def test_a_client_is_disabled_and_gets_another_secret(
    auth: FakeAuth, users: FakeUserStore, capsys: pytest.CaptureFixture[str]
) -> None:
    admin_cli.main(["create-team", "Web"])
    capsys.readouterr()
    client_id, printed = _created(capsys)
    before = users.users[client_id].secret_hash
    assert admin_cli.main(["rotate-secret", client_id]) == 0
    renewed = _value(capsys.readouterr().out, "client_secret")
    assert renewed != printed
    ring, stored = peppers(auth.settings), users.users[client_id].secret_hash
    assert stored != before
    assert ring.secret_matches(renewed.encode(), stored)
    assert not ring.secret_matches(printed.encode(), stored)
    assert admin_cli.main(["disable-client", client_id]) == 0
    assert str(users.users[client_id].user_id) in capsys.readouterr().out
    assert not users.users[client_id].is_active


def test_a_webhook_is_made_for_a_team_and_disabled(
    users: FakeUserStore, webhooks: FakeWebhookStore, capsys: pytest.CaptureFixture[str]
) -> None:
    admin_cli.main(["create-team", "Web"])
    capsys.readouterr()
    assert admin_cli.main(["create-webhook", "--team", "Web"]) == 0
    printed = capsys.readouterr().out
    webhook_id = _value(printed, "webhook_id")
    assert _value(printed, "path") == f"/api/v1/webhooks/jira/{webhook_id}"
    made = webhooks.hooks[uuid.UUID(webhook_id)]
    assert made.team_id == users.teams["Web"]
    # Long enough to be no guess, and kept nowhere.
    assert re.fullmatch("[0-9a-f]{64}", _value(printed, "secret"))
    assert _value(printed, "secret") not in repr(webhooks.hooks)
    assert admin_cli.main(["disable-webhook", webhook_id]) == 0
    assert not made.active
    assert admin_cli.main(["disable-webhook", str(uuid.uuid4())]) == 1
    assert admin_cli.main(["create-webhook", "--team", "Nobody"]) == 1
    assert list(webhooks.hooks) == [uuid.UUID(webhook_id)]


def test_a_refusal_ends_with_an_error_and_changes_nothing(
    users: FakeUserStore, capsys: pytest.CaptureFixture[str]
) -> None:
    admin_cli.main(["create-team", "Web"])
    client_id, _ = _created(capsys)
    assert admin_cli.main(["disable-client", "xc_unknown"]) == 1
    assert "error: " in capsys.readouterr().err
    assert list(users.users) == [client_id]
    assert users.users[client_id].is_active
