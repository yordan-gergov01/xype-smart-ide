"""The in-memory run store meets the same contract as the Postgres adapters
(tests/integration/test_run_store.py)."""

from collections.abc import Awaitable, Callable

import pytest
from support.auth import FakeUserStore
from support.contracts import reports
from support.contracts import runs as contract
from support.runs import FakeRunStore


@pytest.mark.parametrize("check", [*contract.CONTRACT, *reports.CONTRACT], ids=lambda c: c.__name__)
async def test_run_store_contract(check: Callable[[contract.World], Awaitable[None]]) -> None:
    store = FakeRunStore()
    await check(contract.World(store, store, FakeUserStore()))
