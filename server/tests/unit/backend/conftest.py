"""Fixtures for the backend unit tests (fakes only, no I/O)."""

import io
from collections.abc import Sequence

import pytest
from support.backend import FakeProbe, Harness, HarnessFactory

from backend.services.health import DependencyProbe
from common_lib.clock import Clock


@pytest.fixture
def harness_factory(monkeypatch: pytest.MonkeyPatch) -> HarnessFactory:
    def build(
        probes: Sequence[DependencyProbe], *, clock: Clock | None = None, **settings: object
    ) -> Harness:
        logs = io.StringIO()
        monkeypatch.setattr("sys.stdout", logs)
        return Harness(probes, logs, clock=clock, **settings)

    return build


@pytest.fixture
def healthy(harness_factory: HarnessFactory) -> Harness:
    return harness_factory([FakeProbe("database"), FakeProbe("redis"), FakeProbe("broker")])
