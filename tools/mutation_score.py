"""Fail when mutmut's score is below a minimum (ADR-0055).

Usage: python tools/mutation_score.py <mutmut-cicd-stats.json> <minimum percent>
The score is the share of mutants the tests noticed: a failing test, a timeout or a crash.
"""

import json
import sys
from pathlib import Path

NOTICED = ("killed", "timeout", "suspicious", "segfault")
MISSED = ("survived", "no_tests")


def score(stats: dict[str, int]) -> tuple[int, int]:
    """Noticed mutants and all that were tried."""
    noticed = sum(stats[name] for name in NOTICED)
    return noticed, noticed + sum(stats[name] for name in MISSED)


def main(argv: list[str]) -> int:
    path, minimum = Path(argv[1]), float(argv[2])
    stats = json.loads(path.read_text(encoding="utf-8"))
    noticed, tried = score(stats)
    if tried == 0 or stats["check_was_interrupted_by_user"]:
        print("mutation testing did not finish")
        return 1
    percent = 100 * noticed / tried
    print(f"mutation score {percent:.1f}% ({noticed} of {tried}), minimum {minimum:g}%")
    return 0 if percent >= minimum else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
