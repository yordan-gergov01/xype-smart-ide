"""What a run used, as a spine sends it (docs/interfaces.md): numbers and yes or no only."""

from typing import Annotated, Protocol, Self

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

from common_lib.factory import BoxUse, BusyCalls, Tokens, ToolCalls

YEAR_MS = 366 * 86_400_000

type Count = Annotated[int, Field(strict=True, ge=0, le=100_000)]
type Millis = Annotated[int, Field(strict=True, ge=0, le=YEAR_MS)]
type _Tokens = Annotated[int, Field(strict=True, ge=0, le=1_000_000_000_000)]


class StrictBody(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, hide_input_in_errors=True)


class _Body[T](Protocol):
    def value(self) -> T: ...


def value_of[T](body: _Body[T] | None) -> T | None:
    return None if body is None else body.value()


class ToolsBody(StrictBody):
    read: Count
    grep: Count
    glob: Count
    edit: Count
    write: Count
    command: Count

    def value(self) -> ToolCalls:
        return ToolCalls(**self.model_dump())


class BusyBody(StrictBody):
    rate_limit: Count
    overloaded: Count
    server_error: Count
    other: Count

    def value(self) -> BusyCalls:
        return BusyCalls(**self.model_dump())


class TokensBody(StrictBody):
    input: _Tokens
    output: _Tokens
    cache_read: _Tokens
    cache_write: _Tokens

    def value(self) -> Tokens:
        return Tokens(**self.model_dump())


class BoxBody(StrictBody):
    install_ms: Millis
    installed: StrictBool
    peak_mb: Annotated[int, Field(strict=True, ge=0, le=100_000_000)] | None = None
    cpu_ms: Millis | None = None
    out_of_memory: StrictBool | None = None

    @model_validator(mode="after")
    def _use_is_whole(self) -> Self:
        use = (self.peak_mb, self.cpu_ms, self.out_of_memory)
        if None in use and use != (None, None, None):
            raise ValueError("peak_mb, cpu_ms and out_of_memory go together")
        return self

    def value(self) -> BoxUse:
        return BoxUse(**self.model_dump())
