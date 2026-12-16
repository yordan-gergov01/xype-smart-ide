"""The hub stores metadata only: no column may hold code, file names, specs, reviews,
transcripts or any other content (rule 07).

Every text and JSON column is on a reviewed allow-list with the reason it is safe; a
new one fails this test until it is reviewed and added. Token hashes are CHAR(64)
HMAC hex with a CHECK.
"""

from sqlalchemy import ARRAY, CHAR, JSON, LargeBinary, String, Text

from common_lib.models import Base

# column -> why its value is metadata and never content.
REVIEWED_TEXT_COLUMNS = {
    "teams.name": "metadata",
    "users.email": "account identity",
    "users.display_name": "account identity",
    "users.role": "enum (CHECK)",
    "users.client_id": "credential id, not the secret",
    "users.client_secret_hash": "peppered HMAC-SHA256 of a random secret (ADR-0014)",
}


def _columns_of(kind: tuple[type, ...], *, exclude: tuple[type, ...] = ()) -> set[str]:
    return {
        f"{table.name}.{column.name}"
        for table in Base.metadata.sorted_tables
        for column in table.columns
        if isinstance(column.type, kind) and not isinstance(column.type, exclude)
    }


def _hash_columns() -> set[str]:
    return {
        f"{table.name}.{column.name}"
        for table in Base.metadata.sorted_tables
        for column in table.columns
        if isinstance(column.type, CHAR) and column.type.length == 64
    }


def test_every_text_and_json_column_is_reviewed() -> None:
    # JSON covers JSONB; a CHAR that is not a 64-character hash needs review too.
    columns = _columns_of((String, Text, JSON, ARRAY), exclude=(CHAR,))
    columns |= {c for c in _columns_of((CHAR,)) if c not in _hash_columns()}
    assert columns - REVIEWED_TEXT_COLUMNS.keys() == set(), "review and allow-list new columns"
    assert REVIEWED_TEXT_COLUMNS.keys() - columns == set(), "remove stale allow-list entries"


def test_hashes_are_hmac_hex_with_a_check() -> None:
    for table in Base.metadata.sorted_tables:
        checks = {c.name for c in table.constraints if c.name}
        for column in table.columns:
            if isinstance(column.type, CHAR) and column.type.length == 64:
                assert f"ck_{table.name}_{column.name}_hex" in checks, f"{table.name}.{column.name}"


def test_no_column_holds_bytes() -> None:
    """No content column of any kind: the hub never stores payloads (rule 07)."""
    assert _columns_of((LargeBinary,)) == set()
