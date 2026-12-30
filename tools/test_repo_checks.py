"""Tests for the repo check scripts. Run: python -m unittest tools/test_repo_checks.py"""

from __future__ import annotations

import contextlib
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).parent))

from check_commit_msg import check  # noqa: E402
from check_paid_config import CONFIG_FILES, PAID_HOSTS  # noqa: E402
from check_paid_config import findings as paid_config_findings  # noqa: E402
from check_size import glob_to_regex, long_functions  # noqa: E402
from mutation_score import main as mutation_score  # noqa: E402


class CommitMessageTests(unittest.TestCase):
    def test_valid_messages(self) -> None:
        for msg in (
            "feat(runner): add the fake runner",
            "fix(hub,security): reject expired tokens\n\nWhy: tokens outlived sessions.\n\nRefs: XYPE-12",
            "docs: describe local setup",
            "feat(spine)!: rename the job states\n\nBREAKING CHANGE: old job files must be migrated",
            "Merge branch 'master' into feat/x",
            "chore(release): release xype-factory 0.1.0",
        ):
            self.assertEqual(check(msg), [], msg)

    def test_invalid_messages(self) -> None:
        cases = {
            "added stuff": "header must be",
            "feature(spine): add x": "unknown type",
            "feat(payments): add x": "unknown scope",
            "feat(spine): Add x": "lowercase",
            "feat(spine): add x.": "period",
            "feat(spine): " + "x" * 80: "chars >",
            "feat(spine): add x\nbody without blank line": "blank line",
            "feat(spine)!: drop api": "BREAKING CHANGE",
        }
        for msg, expected in cases.items():
            errors = check(msg)
            self.assertTrue(any(expected in e for e in errors), f"{msg!r} -> {errors}")


class SizeCheckTests(unittest.TestCase):
    def test_glob_rules(self) -> None:
        self.assertTrue(glob_to_regex("**/gen/**").match("server/gen/a/b.py"))
        self.assertTrue(glob_to_regex("**/gen/**").match("gen/x.ts"))
        self.assertTrue(glob_to_regex("**/*_pb2.py").match("a/b/c_pb2.py"))
        self.assertFalse(glob_to_regex("src/*.ts").match("src/a/b.ts"))

    def test_long_functions(self) -> None:
        body = "\n".join(["def f():"] + ["    x = 1"] * 50)
        self.assertEqual([(n, ln) for n, ln, _ in long_functions(body, 50)], [("f", 1)])
        self.assertEqual(long_functions("def g():\n    return 1\n", 50), [])


class PaidConfigCheckTests(unittest.TestCase):
    def test_refuses_credential_values(self) -> None:
        for text in (
            "ANTHROPIC_API_KEY=placeholder\n",
            '  CLAUDE_CODE_OAUTH_TOKEN: "x"\n',
            "      - ANTHROPIC_AUTH_TOKEN=x\n",
            "    DEEPSEEK_API_KEY: placeholder\n",
            "export OPENROUTER_API_KEY=x\n",
            "anthropic_api_key=x\n",
            "  ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-x}\n",
            "  ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:-}\n",
            "  ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY}\n",
            "      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}\n",
            "CLAUDE_CODE_USE_BEDROCK=1\n",
            "  CLAUDE_CODE_USE_VERTEX: 0\n",
            "AWS_BEARER_TOKEN_BEDROCK=x\n",
            "OPENAI_API_KEY=x\n",
            "GEMINI_API_KEY=x\n",
            f"ANTHROPIC_BASE_URL=https://{PAID_HOSTS[0]}/v1\n",
            f"  OPENAI_BASE_URL: https://{PAID_HOSTS[-1]}\n",
        ):
            with self.subTest(text=text):
                self.assertEqual(len(paid_config_findings("x.env.example", text)), 1)

    def test_allows_empty_values_and_free_hosts(self) -> None:
        for text in (
            "ANTHROPIC_API_KEY=\n",
            "# ANTHROPIC_API_KEY=x\n",
            "  CLAUDE_CODE_OAUTH_TOKEN: ~\n",
            "OTHER_KEY=anthropic\n",
            "OTEL_BASE_URL=http://otel-collector:4318\n",
            "ANTHROPIC_BASE_URL=\n",
        ):
            with self.subTest(text=text):
                self.assertEqual(paid_config_findings("x.env.example", text), [])

    def test_reports_the_line(self) -> None:
        found = paid_config_findings("deploy/a.yml", "a: 1\nANTHROPIC_API_KEY: x\n")
        self.assertEqual(len(found), 1)
        self.assertTrue(found[0].startswith("deploy/a.yml:2: ANTHROPIC_API_KEY"))

    def test_checks_the_repository_config_files(self) -> None:
        for rel in (
            "deploy/env/.env.example",
            "deploy/docker-compose.yml",
            ".github/workflows/ci.yml",
        ):
            with self.subTest(rel=rel):
                self.assertTrue(any(p.match(rel) for p in CONFIG_FILES))
        self.assertFalse(any(p.match("deploy/env/.env") for p in CONFIG_FILES))



class CiWorkflowTests(unittest.TestCase):
    def test_ci_ok_needs_every_other_job(self) -> None:
        """A job left out of `ci-ok.needs` would never gate a merge."""
        text = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        jobs = re.findall(r"^  ([a-z0-9-]+):$", text.split("\njobs:\n", 1)[1], re.MULTILINE)
        needs = re.search(r"^  ci-ok:\n(?:    .*\n)*?    needs: \[([^\]]*)\]", text, re.MULTILINE)
        self.assertIsNotNone(needs)
        assert needs is not None
        listed = {n.strip() for n in needs.group(1).split(",")}
        self.assertEqual(listed, set(jobs) - {"ci-ok"})


class VitestGuardTests(unittest.TestCase):
    def test_every_vitest_config_installs_the_network_guard(self) -> None:
        """A package without the guard could reach the network or start the real claude."""
        configs = sorted(ROOT.glob("clients/*/vitest.config.*")) + sorted(
            ROOT.glob("packages/*/vitest.config.*")
        )
        self.assertGreaterEqual(len(configs), 2)
        listed = re.compile(r"^\s*setupFiles:\s*\[[^\]]*'\.\./\.\./tools/vitest-network-guard\.mjs'", re.M)
        for config in configs:
            self.assertRegex(config.read_text(encoding="utf-8"), listed, str(config))
        packages = {p.parent for p in ROOT.glob("packages/*/package.json")}
        packages |= {p.parent for p in ROOT.glob("clients/*/package.json")}
        self.assertEqual(packages, {c.parent for c in configs}, "a package without a vitest config")


class PathFilterTests(unittest.TestCase):
    def test_files_the_hub_tests_read_start_them(self) -> None:
        ci = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        found = re.search(r"server=\$\(hit '(.*)'\)", ci)
        assert found is not None
        read = set()
        for test in (ROOT / "server/tests").rglob("*.py"):
            text = test.read_text(encoding="utf-8")
            read |= set(re.findall(r'"(?:packages/)?(factory-(?:spine|pack)/[^"]+)"', text))
        self.assertGreaterEqual(len(read), 3)
        for path in sorted(read):
            self.assertTrue((ROOT / "packages" / path).is_file(), path)
            self.assertRegex(f"packages/{path}", found.group(1))


class DeepCheckTests(unittest.TestCase):
    def test_the_gate_mutates_the_modules_the_weekly_run_does(self) -> None:
        config = json.loads((ROOT / "stryker.config.json").read_text(encoding="utf-8"))
        listed = config["mutate"]
        script = (ROOT / ".factory" / "deep-checks.sh").read_text(encoding="utf-8")
        rules = re.search(r"^  rules='(.*)'$", script, re.MULTILINE)
        assert rules is not None
        names = re.search(r"\((.*)\)", rules.group(1))
        assert names is not None
        folder = "packages/factory-spine/src/"
        self.assertEqual(sorted(listed), sorted(f"{folder}{n}.ts" for n in names.group(1).split("|")))
        self.assertGreater(config["thresholds"]["break"], 0)
        for path in listed:
            self.assertRegex(path, rules.group(1))
            self.assertTrue((ROOT / path).is_file(), path)

    def test_mutation_runs_keep_the_network_guard(self) -> None:
        pure = ROOT / "packages/factory-spine/vitest.pure.config.ts"
        text = pure.read_text(encoding="utf-8")
        self.assertIn("test: { ...base.test, include:", text)
        self.assertNotIn("setupFiles", text)

    def _score(self, minimum: str, **counts: int) -> tuple[int, str]:
        names = ("killed", "survived", "no_tests", "timeout", "suspicious", "segfault")
        stats = dict.fromkeys((*names, "check_was_interrupted_by_user"), 0) | counts
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "stats.json"
            path.write_text(json.dumps(stats), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = mutation_score(["", str(path), minimum])
        return code, out.getvalue()

    def test_a_score_below_the_minimum_fails(self) -> None:
        self.assertEqual(self._score("75", killed=7, timeout=1, survived=1, no_tests=1)[0], 0)
        code, text = self._score("81", killed=7, timeout=1, survived=1, no_tests=1)
        self.assertEqual(code, 1)
        self.assertIn("80.0% (8 of 10)", text)

    def test_a_run_that_did_not_finish_fails(self) -> None:
        self.assertEqual(self._score("0")[0], 1)
        self.assertEqual(self._score("0", killed=9, check_was_interrupted_by_user=1)[0], 1)


if __name__ == "__main__":
    unittest.main()
