"""The evaluation report as JSON (docs/interfaces.md)."""

from collections.abc import Mapping
from datetime import date

from pydantic import BaseModel, ConfigDict

from common_lib.evaluation import Evaluation, JobResults, Measure
from common_lib.factory import AgentName, Lens
from common_lib.runs import Window


class ReportBody(BaseModel):
    # Read from the report's own values, field by field.
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class ShareBody(ReportBody):
    hits: int
    of: int


class MergedWorkBody(ReportBody):
    jobs: int
    turns: float
    agent_seconds: float
    estimated_cost_usd: float


class ResultsBody(ReportBody):
    merged: int
    rejected: int
    # Every measure, also one that nothing is known of.
    shares: Mapping[Measure, ShareBody]
    extra_builds: int
    # Null when no merged job has a recorded run.
    merged_work: MergedWorkBody | None
    # Null when no rejected job has one.
    rejected_cost_usd: float | None


class WeekBody(ResultsBody):
    monday: date

    @classmethod
    def on(cls, monday: date, results: JobResults) -> "WeekBody":
        return cls(monday=monday, **ResultsBody.model_validate(results).model_dump())


class ChecksBody(ReportBody):
    passed: int
    failed: int
    timed_out: int
    stopped: int


class ToolsBody(ReportBody):
    read: int
    grep: int
    glob: int
    edit: int
    write: int
    command: int


class BusyBody(ReportBody):
    rate_limit: int
    overloaded: int
    server_error: int
    other: int


class TokensBody(ReportBody):
    input: int
    output: int
    cache_read: int
    cache_write: int


class UseBody(ReportBody):
    counted: int
    tools: ToolsBody | None
    busy: BusyBody | None
    tokens_told: int
    tokens: TokensBody | None
    boxes_told: int
    peak_mb: int | None
    cpu_seconds: float | None


class AgentBody(ReportBody):
    agent: AgentName
    runs: int
    failed: int
    used_up: int
    no_progress: ShareBody
    accepted: ShareBody
    median_turns: float
    median_seconds: float
    estimated_cost_usd: float
    use: UseBody


class VersionBody(ReportBody):
    agent: AgentName
    model: str
    instructions: str | None
    first: date
    last: date
    runs: int
    failed: int
    median_turns: float
    median_seconds: float
    median_cost_usd: float


class FindingsBody(ReportBody):
    reviews: int
    blockers: int
    majors: int
    minors: int
    refuted: int


class LensBody(ReportBody):
    lens: Lens
    changes: ShareBody
    # Null when no review's findings were reported.
    findings: FindingsBody | None


class ChoicesBody(ReportBody):
    repositories: list[str]
    models: list[str]


class EvaluationResponse(ReportBody):
    first: date
    last: date
    jobs: ResultsBody
    before: ResultsBody
    weeks: list[WeekBody]
    checks: ChecksBody
    agents: list[AgentBody]
    versions: list[VersionBody]
    lenses: list[LensBody]
    choices: ChoicesBody

    @classmethod
    def of(cls, window: Window, report: Evaluation) -> "EvaluationResponse":
        return cls(
            first=window.first,
            last=window.last,
            jobs=ResultsBody.model_validate(report.jobs),
            before=ResultsBody.model_validate(report.before),
            weeks=[WeekBody.on(monday, results) for monday, results in report.weeks.items()],
            checks=ChecksBody.model_validate(report.checks),
            agents=[AgentBody.model_validate(entry) for entry in report.agents],
            versions=[VersionBody.model_validate(entry) for entry in report.versions],
            lenses=[LensBody.model_validate(entry) for entry in report.lenses],
            choices=ChoicesBody.model_validate(report.choices),
        )
