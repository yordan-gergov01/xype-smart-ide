"""How agents' work was judged, as rows and back: verdicts, findings, documents."""

from collections.abc import Mapping
from dataclasses import fields

from common_lib.factory import (
    AgentName,
    AnswerChecked,
    FindingsSettled,
    JobRef,
    Lens,
    ReviewVerdict,
    Stage,
    Verdict,
)
from common_lib.models import AnswerChecked as AnswerRow
from common_lib.models import FindingsSettled as FindingsRow
from common_lib.models import JobEvent
from common_lib.models import ReviewVerdict as ReviewVerdictRow

type Judgement = ReviewVerdict | FindingsSettled | AnswerChecked
type JudgementRow = ReviewVerdictRow | FindingsRow | AnswerRow

_LEDGER = ("event_id", "job", "at")


def judgement_of(ledger: JobEvent, job: JobRef, row: JudgementRow) -> Judgement:
    event_id, at = ledger.event_id, ledger.at
    match row:
        case ReviewVerdictRow():
            lens, verdict = Lens(row.lens), Verdict(row.verdict)
            return ReviewVerdict(event_id, job, at, lens, row.review_round, verdict)
        case AnswerRow():
            stage, agent = Stage(row.stage), AgentName(row.agent)
            return AnswerChecked(event_id, job, at, stage, agent, row.accepted)
        case FindingsRow():
            return FindingsSettled(
                event_id=event_id,
                job=job,
                at=at,
                lens=Lens(row.lens),
                review_round=row.review_round,
                blockers=row.blockers,
                majors=row.majors,
                minors=row.minors,
                refuted=row.refuted,
            )


def judgement_row(
    position: int, event: Judgement
) -> tuple[type[JudgementRow], Mapping[str, object]]:
    """The columns are the event's own fields; what every event has is in the ledger."""
    own = {f.name: getattr(event, f.name) for f in fields(event) if f.name not in _LEDGER}
    columns = {"position": position, **own}
    match event:
        case ReviewVerdict():
            return ReviewVerdictRow, columns
        case FindingsSettled():
            return FindingsRow, columns
        case AnswerChecked():
            return AnswerRow, columns
