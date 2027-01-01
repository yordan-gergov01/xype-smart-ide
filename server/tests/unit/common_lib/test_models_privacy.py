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
    # The run store (ADR-0047). A CHECK holds every one of them to its words or pattern.
    "projects.repository": "GitHub owner/name, lowercase (CHECK pattern: no spaces)",
    "jobs.issue": "a GitHub number or a Jira key such as ABC-12: an id (CHECK pattern)",
    "jobs.stage": "enum (CHECK)",
    "jobs.status": "enum (CHECK)",
    "jobs.rule_band": "enum (CHECK)",
    "jobs.risk_band": "enum (CHECK)",
    "job_events.type": "enum (CHECK)",
    "stage_transitions.name": "enum (CHECK)",
    "stage_transitions.actor": "enum (CHECK)",
    "stage_transitions.from_stage": "enum (CHECK)",
    "stage_transitions.from_status": "enum (CHECK)",
    "stage_transitions.to_stage": "enum (CHECK)",
    "stage_transitions.to_status": "enum (CHECK)",
    "stage_transitions.band": "enum (CHECK)",
    "agent_runs.stage": "enum (CHECK)",
    "agent_runs.agent": "enum (CHECK)",
    "agent_runs.model": "a Claude model's id or alias, or `other` (CHECK pattern)",
    "agent_runs.outcome": "enum (CHECK)",
    "agent_runs.instructions": "12 hex digits of a digest of the agent's instructions (CHECK)",
    "agent_runs.claude_version": "Claude Code's version number (CHECK pattern)",
    "checks_runs.stage": "enum (CHECK)",
    "checks_runs.outcome": "enum (CHECK)",
    "troubles.stage": "enum (CHECK)",
    "troubles.trouble": "enum (CHECK)",
    "settled_findings.lens": "enum (CHECK)",
    "checked_answers.stage": "enum (CHECK)",
    "checked_answers.agent": "enum (CHECK)",
    "verdicts.lens": "enum (CHECK)",
    "verdicts.verdict": "enum (CHECK)",
    # Webhooks (ADR-0068), CHECKed as the run store is.
    "webhooks.source": "enum (CHECK)",
    "webhook_deliveries.issue": "a Jira key such as ABC-12: an id (CHECK pattern)",
    "webhook_deliveries.kind": "enum (CHECK)",
}
CHECKED_TABLES = (
    "projects",
    "jobs",
    "job_events",
    "stage_transitions",
    "agent_runs",
    "verdicts",
    "checks_runs",
    "box_uses",
    "troubles",
    "settled_findings",
    "checked_answers",
    "webhooks",
    "webhook_deliveries",
)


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


def test_every_text_column_that_others_fill_has_a_check() -> None:
    """These rows come from many machines: the database itself refuses free text."""
    for column in REVIEWED_TEXT_COLUMNS:
        table, name = column.split(".")
        if table in CHECKED_TABLES:
            checks = {c.name for c in Base.metadata.tables[table].constraints}
            assert f"ck_{table}_{name}" in checks, column
