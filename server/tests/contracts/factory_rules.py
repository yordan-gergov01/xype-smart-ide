"""What must hold for every job, whatever its transitions: CrossHair looks for a counterexample
(ADR-0055). `crosshair check` reads the `pre:` and `post:` lines; pytest does not run this
file. Finding none is not a proof."""

import uuid
from datetime import UTC, datetime

from common_lib.factory import (
    Actor,
    JobRef,
    JobState,
    RiskBand,
    Stage,
    StageTransition,
    Status,
    TransitionName,
    higher_band,
)

AT = datetime(2026, 1, 1, tzinfo=UTC)
JOB = JobRef(repository="acme/shop", issue=1, created_at=AT)
# Written out, so that the rule under test does not judge itself.
RANK = {None: 0, RiskBand.LOW: 1, RiskBand.MEDIUM: 2, RiskBand.HIGH: 3}


def highest_band(a: RiskBand | None, b: RiskBand | None) -> RiskBand | None:
    """post: RANK[__return__] == max(RANK[a], RANK[b])"""
    return higher_band(a, b)


def _step(
    seq: int, name: TransitionName, to: tuple[Stage, Status], band: RiskBand, pr: int
) -> StageTransition:
    return StageTransition(
        event_id=uuid.UUID(int=seq),
        job=JOB,
        at=AT,
        seq=seq,
        name=name,
        actor=Actor.SPINE,
        from_stage=Stage.GATE,
        from_status=Status.ACTIVE,
        since=AT,
        to_stage=to[0],
        to_status=to[1],
        review_round=seq,
        band=band,
        pr=pr,
    )


def two_steps_in_any_order(
    names: tuple[TransitionName, TransitionName],
    ends: tuple[tuple[Stage, Status], tuple[Stage, Status]],
    bands: tuple[RiskBand, RiskBand],
    pulls: tuple[int, int],
) -> bool:
    """Two transitions leave the same job whichever arrives first.

    pre: pulls[0] > 0 and pulls[1] > 0
    post: __return__
    """
    first = _step(1, names[0], ends[0], bands[0], pulls[0])
    second = _step(2, names[1], ends[1], bands[1], pulls[1])
    new = JobState.new(AT)
    return new.after(first).after(second) == new.after(second).after(first)
