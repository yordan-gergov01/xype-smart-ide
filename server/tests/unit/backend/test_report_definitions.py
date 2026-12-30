"""No number without a definition: everything the reports answer is explained in
docs/interfaces.md, where a person looks up what it counts and where it comes from."""

import re
from pathlib import Path
from typing import get_args

import pytest
from pydantic import BaseModel

from backend.api.evaluation_models import EvaluationResponse
from backend.api.system_models import SystemResponse
from common_lib.evaluation import Measure
from common_lib.factory import AgentName
from common_lib.system import SystemSign

ROOT = Path(__file__).resolve().parents[4]
DOCS = ROOT / "docs/interfaces.md"
DASHBOARD = ROOT / "clients/webview-ui/src/hub/reports.ts"


def _defined(title: str) -> set[str]:
    """The names in the first column of the section's tables whose row says something."""
    text = DOCS.read_text("utf-8")
    section = text.split(f"### {title}\n")[1].split("\n### ")[0]
    rows = re.findall(r"^\| (`.+?`.*?) *\| *([^|\s][^|]*)\|", section, re.MULTILINE)
    return {name for cell, _ in rows for name in re.findall(r"`([^`]+)`", cell)}


def _names(kind: object) -> set[str]:
    """Every field of a response model, and of the models in it."""
    found: set[str] = set()
    for part in get_args(kind) or (kind,):
        if part is not kind:
            found |= _names(part)
        elif isinstance(part, type) and issubclass(part, BaseModel):
            for name, field in part.model_fields.items():
                found |= {name} | _names(field.annotation)
    return found


@pytest.mark.parametrize(
    ("constant", "words"), [("MEASURES", Measure), ("SIGNS", SystemSign), ("AGENTS", AgentName)]
)
def test_the_dashboard_knows_every_word(
    constant: str, words: type[Measure] | type[SystemSign] | type[AgentName]
) -> None:
    text = DASHBOARD.read_text("utf-8")
    listed = text.split(f"export const {constant} = [")[1].split("]")[0]
    assert re.findall(r"'([^']+)'", listed) == [str(word) for word in words]


@pytest.mark.parametrize(
    ("title", "model", "words"),
    [
        ("`GET /api/v1/evaluation`", EvaluationResponse, Measure),
        ("`GET /api/v1/system`", SystemResponse, SystemSign),
    ],
    ids=["evaluation", "system"],
)
def test_every_number_has_a_definition(
    title: str, model: type[BaseModel], words: type[Measure] | type[SystemSign]
) -> None:
    needed = _names(model) | {str(word) for word in words}
    assert len(needed) > 20
    assert needed - _defined(title) == set()
