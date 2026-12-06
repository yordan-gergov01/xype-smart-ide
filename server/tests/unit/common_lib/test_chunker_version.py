"""The server indexes one chunker version (ADR-0017); the client's constant must match,
or every client would be refused at Hello (or, worse, a bump on one side alone would be
caught only by the scheduled end-to-end run)."""

import re
from pathlib import Path

from common_lib.merkle import CHUNKER_VERSION

CLIENT = Path(__file__).resolve().parents[4] / "clients/xype-ai/src/context/version.ts"


def test_the_client_announces_the_version_the_server_indexes() -> None:
    found = re.search(r"^export const CHUNKER_VERSION = (\d+);$", CLIENT.read_text("utf-8"), re.M)
    assert found is not None
    assert int(found.group(1)) == CHUNKER_VERSION
