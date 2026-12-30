"""What a run used, as columns and back (`agent_runs`, `box_uses`)."""

from collections.abc import Mapping
from dataclasses import asdict

from common_lib.factory import AgentRun, BoxUse, BusyCalls, Tokens, ToolCalls
from common_lib.models import AgentRun as AgentRunRow
from common_lib.models import BoxUse as BoxUseRow

type _Counts = ToolCalls | BusyCalls | Tokens
# The columns of each group start with its name here.
_GROUPS: Mapping[str, type[_Counts]] = {"tool": ToolCalls, "busy": BusyCalls, "tokens": Tokens}


def _columns(prefix: str, counts: _Counts | None) -> dict[str, object]:
    names = _GROUPS[prefix].__slots__
    values = {} if counts is None else asdict(counts)
    return {f"{prefix}_{name}": values.get(name) for name in names}


def _group[T: (ToolCalls, BusyCalls, Tokens)](
    row: AgentRunRow, prefix: str, kind: type[T]
) -> T | None:
    values = {name: getattr(row, f"{prefix}_{name}") for name in kind.__slots__}
    return None if None in values.values() else kind(**values)


def run_columns(run: AgentRun) -> dict[str, object]:
    return {
        **_columns("tool", run.tools),
        **_columns("busy", run.busy),
        **_columns("tokens", run.tokens),
        "instructions": run.instructions,
        "claude_version": run.claude_version,
    }


def tools_of(row: AgentRunRow) -> ToolCalls | None:
    return _group(row, "tool", ToolCalls)


def busy_of(row: AgentRunRow) -> BusyCalls | None:
    return _group(row, "busy", BusyCalls)


def tokens_of(row: AgentRunRow) -> Tokens | None:
    return _group(row, "tokens", Tokens)


def box_of(row: BoxUseRow | None) -> BoxUse | None:
    if row is None:
        return None
    return BoxUse(
        install_ms=row.install_ms,
        installed=row.installed,
        peak_mb=row.peak_mb,
        cpu_ms=row.cpu_ms,
        out_of_memory=row.out_of_memory,
    )
