"""The system report as JSON (docs/interfaces.md)."""

from collections.abc import Mapping
from datetime import date, datetime

from backend.api.evaluation_models import BusyBody, ReportBody
from backend.api.job_models import SpreadBody
from common_lib.factory import Stage, Status
from common_lib.runs import Window
from common_lib.system import SystemReport, SystemSign


class SignBody(ReportBody):
    times: int
    jobs: int
    # Null where nothing says how many times it went well.
    of: int | None


class StageLoadBody(ReportBody):
    stage: Stage
    jobs: int
    active: SpreadBody
    waiting: SpreadBody


class QueuedBody(ReportBody):
    stage: Stage
    status: Status
    jobs: int
    oldest: datetime


class SystemResponse(ReportBody):
    first: date
    last: date
    stages: list[StageLoadBody]
    queue: list[QueuedBody]
    # Every sign, also one that nobody saw.
    signs: Mapping[SystemSign, SignBody]
    # Null when no run told.
    repeated: BusyBody | None
    median_install_seconds: float | None
    repositories: list[str]

    @classmethod
    def of(cls, window: Window, report: SystemReport) -> "SystemResponse":
        return cls(
            first=window.first,
            last=window.last,
            stages=[
                StageLoadBody(
                    stage=load.stage,
                    jobs=load.jobs,
                    active=SpreadBody.of(load.active),
                    waiting=SpreadBody.of(load.waiting),
                )
                for load in report.stages
            ],
            queue=[QueuedBody.model_validate(entry) for entry in report.queue],
            signs={sign: SignBody.model_validate(count) for sign, count in report.signs.items()},
            repeated=None if report.repeated is None else BusyBody.model_validate(report.repeated),
            median_install_seconds=report.median_install_seconds,
            repositories=list(report.repositories),
        )
