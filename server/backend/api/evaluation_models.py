"""The evaluation report as JSON (docs/interfaces.md)."""

from datetime import date

from pydantic import BaseModel, ConfigDict

from common_lib.evaluation import Evaluation, Share
from common_lib.factory import AgentName, Lens
from common_lib.runs import Window


class _Body(BaseModel):
    # Read from the report's own values, field by field.
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class ShareBody(_Body):
    hits: int
    of: int


class FirstTimeBody(_Body):
    spec: ShareBody
    checks: ShareBody
    review: ShareBody


class JobResultsBody(_Body):
    merged: int
    rejected: int
    first_time: FirstTimeBody
    untouched: ShareBody
    stopped: ShareBody
    rebuilt: ShareBody
    extra_builds: int
    escaped: ShareBody


class MergedWorkBody(_Body):
    jobs: int
    turns: float
    agent_seconds: float
    estimated_cost_usd: float


class ChecksBody(_Body):
    passed: int
    failed: int
    timed_out: int
    stopped: int


class AgentBody(_Body):
    agent: AgentName
    runs: int
    failed: int
    used_up: int
    no_progress: ShareBody
    accepted: ShareBody
    median_turns: float
    median_seconds: float
    estimated_cost_usd: float


class FindingsBody(_Body):
    reviews: int
    blockers: int
    majors: int
    minors: int
    refuted: int


class LensBody(_Body):
    lens: Lens
    changes: ShareBody
    # Null when no review's findings were reported.
    findings: FindingsBody | None


class EvaluationResponse(_Body):
    first: date
    last: date
    jobs: JobResultsBody
    # Null when no merged job has a recorded run.
    merged_work: MergedWorkBody | None
    # Null when no rejected job has one.
    rejected_cost_usd: float | None
    checks: ChecksBody
    agents: list[AgentBody]
    lenses: list[LensBody]

    @classmethod
    def of(cls, window: Window, report: Evaluation) -> "EvaluationResponse":
        jobs = report.jobs
        # In the order of `FIRST_TIME`.
        spec, checks, review = (_share(share) for share in jobs.first_time.values())
        return cls(
            first=window.first,
            last=window.last,
            jobs=JobResultsBody(
                merged=jobs.merged,
                rejected=jobs.rejected,
                first_time=FirstTimeBody(spec=spec, checks=checks, review=review),
                untouched=_share(jobs.untouched),
                stopped=_share(jobs.stopped),
                rebuilt=_share(jobs.rebuilt),
                extra_builds=jobs.extra_builds,
                escaped=_share(jobs.escaped),
            ),
            merged_work=(
                None
                if report.merged_work is None
                else MergedWorkBody.model_validate(report.merged_work)
            ),
            rejected_cost_usd=(
                None if report.rejected_cost_usd is None else float(report.rejected_cost_usd)
            ),
            checks=ChecksBody.model_validate(report.checks),
            agents=[AgentBody.model_validate(entry) for entry in report.agents],
            lenses=[LensBody.model_validate(entry) for entry in report.lenses],
        )


def _share(share: Share) -> ShareBody:
    return ShareBody.model_validate(share)
