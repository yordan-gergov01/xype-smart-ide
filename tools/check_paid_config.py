"""Fail when tracked configuration sets a paid model credential (ADR-0012).

Jobs run on the user's own Claude Code login; API-key mode stays off until the owner
approves it, and XYPE never handles a Claude OAuth token. This checks the files that
configure services: env templates, compose files and CI workflows. It reads only files
tracked by git, so a real `.env` (git-ignored) is never opened.

Refused, case-insensitively, with or without `export`:
- a variable in PAID_KEYS (credentials, or a switch to a paid cloud backend) with any
  value, a pass-through (`${VAR}`), a compose default or a CI expression
  (`${{ secrets.X }}`): the hub never needs one, and Claude Code reads them from the
  user's own environment;
- a `*_BASE_URL` naming a host from tools/paid_api_hosts.txt (a paid gateway).
Only an empty value is allowed.
Limits: one assignment per line at its start; assignments inside a command line
(`docker run -e KEY=value`), YAML flow collections, block scalars and quoted compose
defaults are not parsed.

Usage: python tools/check_paid_config.py
"""

from __future__ import annotations

import re
import sys

from check_size import ROOT, git_files, glob_to_regex

CONFIG_FILES = tuple(
    glob_to_regex(g)
    for g in (
        "**/.env.example",
        "**/*.env.example",
        "deploy/**/*.yml",
        "deploy/**/*.yaml",
        ".github/workflows/*.yml",
        ".github/workflows/*.yaml",
    )
)
# KEY=value (env files, compose list form) or KEY: value (YAML maps).
ASSIGNMENT = re.compile(
    r"""^\s*(?:-\s*)?(?:export\s+)?["']?(?P<key>[A-Za-z][A-Za-z0-9_]*)["']?\s*[:=]\s*["']?"""
    r"""(?P<value>[^"'\s#]*)""",
    re.MULTILINE,
)
PAID_KEYS = {
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "AWS_BEARER_TOKEN_BEDROCK",
    "OPENROUTER_API_KEY",
    "DEEPSEEK_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
}
EMPTY_VALUES = {"", "~", "null"}
PAID_HOSTS = tuple(
    line.strip().split("/")[0]
    for line in (ROOT / "tools" / "paid_api_hosts.txt").read_text(encoding="utf-8").splitlines()
    if line.strip() and not line.startswith("#")
)


def refusal(key: str, value: str) -> str | None:
    key = key.upper()
    if key.endswith("_BASE_URL"):
        hit = any(host in value.lower() for host in PAID_HOSTS)
        return "points at a paid API host" if hit else None
    if key not in PAID_KEYS or value.lower() in EMPTY_VALUES:
        return None
    return "sets a paid model credential or backend"


def findings(rel: str, text: str) -> list[str]:
    problems = []
    for match in ASSIGNMENT.finditer(text):
        reason = refusal(match["key"], match["value"])
        if reason:
            line = text.count("\n", 0, match.start("key")) + 1
            problems.append(f"{rel}:{line}: {match['key']} {reason} (the owner's approval needed)")
    return problems


def main() -> int:
    files = [f for f in git_files("ls-files") if any(p.match(f) for p in CONFIG_FILES)]
    problems = [
        problem
        for f in files
        # A tracked symlink could point at a real .env: never follow one.
        if (ROOT / f).is_file() and not (ROOT / f).is_symlink()
        for problem in findings(f, (ROOT / f).read_text(encoding="utf-8"))
    ]
    for problem in problems:
        print(problem, file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
