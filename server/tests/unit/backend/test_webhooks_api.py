"""Webhooks over HTTP: only signed bytes are read, one delivery counts once, and of a ticket
nothing but its key is kept or logged (ADR-0068)."""

import asyncio
import json
import uuid
from collections.abc import Awaitable, Callable

import httpx
import pytest
from support.auth import FakeUserStore
from support.backend import Harness, HarnessFactory, bearer, emitted
from support.clock import FakeClock
from support.contracts import webhooks as contract
from support.webhooks import FakeWebhookStore, callback, signed

from backend.core.auth import peppers
from backend.services.webhooks import WebhookAdmin
from common_lib.settings import new_keyed_secret
from common_lib.tuning import WEBHOOKS_PER_MINUTE
from common_lib.webhooks import NewWebhook, WebhookSource

ASKED = "/api/v1/tickets/changes"


@pytest.mark.parametrize("check", contract.CONTRACT, ids=lambda c: c.__name__)
async def test_store_contract(check: Callable[[contract.World], Awaitable[None]]) -> None:
    await check(contract.World(FakeWebhookStore(), FakeUserStore()))


async def _webhook(harness: Harness) -> NewWebhook:
    team = harness.auth.users.teams.get("Web") or await harness.auth.users.create_team("Web")
    admin = WebhookAdmin(harness.webhooks, peppers=peppers(harness.settings))
    return await admin.create(team, WebhookSource.JIRA)


async def _post(
    harness: Harness, webhook: object, body: bytes, headers: dict[str, str]
) -> httpx.Response:
    async with harness.client() as client:
        return await client.post(f"/api/v1/webhooks/jira/{webhook}", content=body, headers=headers)


async def _latest(harness: Harness, *keys: str) -> dict[str, str]:
    who = await bearer(harness, name=uuid.uuid4().hex)
    async with harness.client() as client:
        answer = await client.get(ASKED, params={"key": keys}, headers=who)
    assert answer.status_code == 200
    return {one["key"]: one["kind"] for one in answer.json()["changes"]}


@pytest.mark.parametrize(
    ("body", "kind"),
    [
        (callback(), "changed"),
        (callback(category="done"), "closed"),
        (callback(event="jira:issue_deleted", category="done"), "deleted"),
        (callback(event="comment_created"), "changed"),
        (b'{"webhookEvent":"comment_created","issue":{"key":"ABC-12"}}', "changed"),
    ],
)
async def test_a_signed_change_reaches_the_team(healthy: Harness, body: bytes, kind: str) -> None:
    made = await _webhook(healthy)
    answer = await _post(healthy, made.webhook_id, body, signed(body, made.secret))
    assert (answer.status_code, answer.json()) == (200, {"stored": True})
    assert await _latest(healthy, "ABC-12", "ABC-13") == {"ABC-12": kind}


async def test_the_same_delivery_is_answered_well_and_stored_once(healthy: Harness) -> None:
    made, body = await _webhook(healthy), callback()
    headers = signed(body, made.secret)
    answers = await asyncio.gather(
        *(_post(healthy, made.webhook_id, body, headers) for _ in range(10))
    )
    assert {answer.status_code for answer in answers} == {200}
    assert sum(answer.json()["stored"] for answer in answers) == 1


async def test_every_refusal_looks_the_same_and_asks_no_store(healthy: Harness) -> None:
    made, other, body = await _webhook(healthy), await _webhook(healthy), callback()
    good = signed(body, made.secret)
    healthy.webhooks.asked = 0
    requests: list[tuple[object, bytes, dict[str, str]]] = [
        (made.webhook_id, body.replace(b"ABC-12", b"ABC-13"), good),
        (made.webhook_id, body, signed(body, other.secret)),
        (
            made.webhook_id,
            body,
            {**good, "x-hub-signature": "sha256=\u00e9"},
        ),
        (made.webhook_id, body, {**good, "x-hub-signature": good["x-hub-signature"][7:]}),
        (made.webhook_id, body, {}),
        (uuid.uuid4(), body, good),
        ("not-an-id", body, good),
    ]
    for webhook, sent, headers in requests:
        raw = {name: value.encode("latin-1") for name, value in headers.items()}
        answer = await _post(healthy, webhook, sent, raw)  # type: ignore[arg-type]
        assert (answer.status_code, answer.json()) == (401, {"error": "webhook_refused"})
    assert healthy.webhooks.asked == 0


async def test_a_disabled_webhook_is_refused_like_an_unknown_one(healthy: Harness) -> None:
    made, body = await _webhook(healthy), callback()
    await healthy.webhooks.disable(made.webhook_id)
    answer = await _post(healthy, made.webhook_id, body, signed(body, made.secret))
    assert (answer.status_code, answer.json()) == (401, {"error": "webhook_refused"})


@pytest.mark.parametrize(
    "body",
    [
        callback(event="jira:version_released").replace(b'"issue"', b'"version"'),
        callback(key="fix the login bug"),
        callback(key="ABC-12\n"),
    ],
)
async def test_what_is_about_no_ticket_is_taken_and_dropped(healthy: Harness, body: bytes) -> None:
    made = await _webhook(healthy)
    answer = await _post(healthy, made.webhook_id, body, signed(body, made.secret))
    assert (answer.status_code, answer.json()) == (200, {"stored": False})


@pytest.mark.parametrize(
    "body", [b"", b"[]", b"{}", b"\xff", b"[" * 100_000, b'{"webhookEvent":1}']
)
async def test_a_signed_body_in_no_known_form_is_invalid(healthy: Harness, body: bytes) -> None:
    made = await _webhook(healthy)
    answer = await _post(healthy, made.webhook_id, body, signed(body, made.secret))
    assert (answer.status_code, answer.json()) == (422, {"error": "invalid_request"})


@pytest.mark.parametrize("identifier", ["", "x" * 201])
async def test_a_delivery_needs_an_id(healthy: Harness, identifier: str) -> None:
    made, body = await _webhook(healthy), callback()
    answer = await _post(healthy, made.webhook_id, body, signed(body, made.secret, identifier))
    assert answer.status_code == 422


async def test_too_many_wait_and_too_long_a_body_is_refused(
    harness_factory: HarnessFactory,
) -> None:
    clock = FakeClock(contract.NOW)
    healthy = harness_factory([], clock=clock)
    made, body = await _webhook(healthy), callback()
    headers = signed(body, made.secret)
    await healthy.auth.limiter.acquire(
        f"webhook:{made.webhook_id}",
        limit=WEBHOOKS_PER_MINUTE,
        period_seconds=60,
        now=clock.now(),
        cost=WEBHOOKS_PER_MINUTE - 1,
    )
    answers = [await _post(healthy, made.webhook_id, body, headers) for _ in range(2)]
    assert [answer.status_code for answer in answers] == [200, 429]
    assert int(answers[1].headers["retry-after"]) >= 1
    long = b" " * (healthy.settings.max_body_bytes + 1)
    answer = await _post(healthy, made.webhook_id, long, signed(long, made.secret))
    assert (answer.status_code, answer.json()) == (413, {"error": "body_too_large"})


async def test_a_store_that_is_down_makes_the_source_try_again(healthy: Harness) -> None:
    made, body = await _webhook(healthy), callback()
    healthy.webhooks.down = True
    answer = await _post(healthy, made.webhook_id, body, signed(body, made.secret))
    assert answer.status_code == 503


async def test_secrets_survive_one_change_of_the_pepper(harness_factory: HarnessFactory) -> None:
    before = harness_factory([])
    made, body = await _webhook(before), callback()
    old = before.settings.auth_pepper_current
    new = new_keyed_secret("pepper-next")
    for settings, status in (
        ({"auth_pepper_current": new, "auth_pepper_previous": old}, 200),
        ({"auth_pepper_current": new}, 401),
    ):
        after = harness_factory([], **settings)
        after.webhooks.hooks = before.webhooks.hooks
        answer = await _post(after, made.webhook_id, body, signed(body, made.secret))
        assert answer.status_code == status


async def test_only_the_key_of_a_ticket_is_kept_and_nothing_is_logged(healthy: Harness) -> None:
    made, body = await _webhook(healthy), callback()
    headers = signed(body, made.secret, "SECRET-DELIVERY")
    await _post(healthy, made.webhook_id, body, headers)
    await _post(healthy, made.webhook_id, body + b" ", headers)
    unknown = body.replace(b"webhookEvent", b"SECRET-FORM")
    refused = await _post(healthy, made.webhook_id, unknown, signed(unknown, made.secret))
    assert (refused.status_code, refused.json()) == (422, {"error": "invalid_request"})
    assert await _latest(healthy, "ABC-12") == {"ABC-12": "changed"}
    kept = repr(healthy.webhooks.hooks)
    assert "ABC-12" in kept
    for text in (kept, emitted(healthy)):
        for secret in ("SECRET-", "secret-site", "atlassian", made.secret):
            assert secret not in text
    assert "ABC-12" not in emitted(healthy)
    assert made.secret not in repr(made)


async def test_changes_are_asked_by_a_signed_in_person_about_real_keys(healthy: Harness) -> None:
    who = await bearer(healthy)
    async with healthy.client() as client:
        assert (await client.get(ASKED, params={"key": "ABC-12"})).status_code == 401
        for keys in ([], ["abc-12"], ["fix the bug"], [f"ABC-{n}" for n in range(1, 52)]):
            answer = await client.get(ASKED, params={"key": keys}, headers=who)
            assert answer.status_code == 422, json.dumps(keys)


async def test_another_team_does_not_learn_of_a_change(healthy: Harness) -> None:
    made, body = await _webhook(healthy), callback()
    await _post(healthy, made.webhook_id, body, signed(body, made.secret))
    who = await bearer(healthy, team="Other")
    async with healthy.client() as client:
        answer = await client.get(ASKED, params={"key": "ABC-12"}, headers=who)
    assert answer.json() == {"changes": []}
