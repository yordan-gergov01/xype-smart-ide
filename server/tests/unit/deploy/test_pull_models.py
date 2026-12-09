"""`deploy/docker/ollama/pull-models.sh` against a fake `ollama`: a model pinned to its
content (the SHA-256 of its manifest's sorted blob digests) is checked against the
manifest on the volume, whether just pulled or already present, so a re-pushed tag
fails instead of silently changing the model."""

import hashlib
import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[4] / "deploy" / "docker" / "ollama" / "pull-models.sh"
SH = shutil.which("sh")
MODEL = "coder:1.5b"
BLOBS = ["ab" * 32, "cd" * 32]
REPUSHED = ["ab" * 32, "ef" * 32]  # same weights, another template

# `serve` sleeps, `list` answers, `show` succeeds once the manifest exists, and `pull`
# stores a library model's manifest naming the blobs in $FAKE_BLOBS.
FAKE_OLLAMA = """#!/bin/sh
manifest="$OLLAMA_MODELS/manifests/registry.ollama.ai/library/${2%%:*}/${2#*:}"
case "$1" in
    serve) exec sleep 30 ;;
    list) exit 0 ;;
    show) [ -f "$manifest" ] ;;
    pull)
        # Ollama stores a namespaced model outside library/.
        case "$2" in */*) exit 0 ;; esac
        mkdir -p "$(dirname "$manifest")"
        for blob in $FAKE_BLOBS; do printf '{"digest":"sha256:%s"}' "$blob"; done > "$manifest"
        ;;
esac
"""

pytestmark = pytest.mark.skipif(SH is None, reason="needs a POSIX sh")


def pin(blobs: list[str]) -> str:
    lines = "".join(f'"digest":"sha256:{blob}"\n' for blob in sorted(blobs))
    return hashlib.sha256(lines.encode()).hexdigest()


def _run(
    tmp_path: Path, models: str, blobs: list[str], *, present: list[str] | None = None
) -> subprocess.CompletedProcess[str]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fake = bin_dir / "ollama"
    fake.write_bytes(FAKE_OLLAMA.encode())
    fake.chmod(0o755)
    models_dir = tmp_path / "models"
    if present is not None:
        stored = models_dir / "manifests/registry.ollama.ai/library/coder/1.5b"
        stored.parent.mkdir(parents=True)
        stored.write_text("".join(f'{{"digest":"sha256:{b}"}}' for b in present))
    env = {
        **os.environ,
        "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
        "OLLAMA_MODELS": str(models_dir),
        "OLLAMA_PULL_MODELS": models,
        "FAKE_BLOBS": " ".join(blobs),
    }
    assert SH is not None
    return subprocess.run(  # noqa: S603 - a fixed script with a fake ollama
        [SH, str(SCRIPT)], env=env, capture_output=True, text=True, timeout=60, check=False
    )


def test_a_pulled_model_with_its_pinned_content_passes(tmp_path: Path) -> None:
    done = _run(tmp_path, f"{MODEL}@sha256:{pin(BLOBS)}", BLOBS)
    assert done.returncode == 0, done.stderr
    assert f"pinned: {MODEL}" in done.stdout


def test_a_re_pushed_tag_fails_even_with_the_same_weights(tmp_path: Path) -> None:
    done = _run(tmp_path, f"{MODEL}@sha256:{pin(BLOBS)}", REPUSHED)
    assert done.returncode == 1
    assert "does not match its pinned digest" in done.stderr


def test_a_present_model_is_checked_without_a_pull(tmp_path: Path) -> None:
    done = _run(tmp_path, f"{MODEL}@sha256:{pin(BLOBS)}", REPUSHED, present=BLOBS)
    assert done.returncode == 0, done.stderr
    assert f"present: {MODEL}" in done.stdout
    assert f"pinned: {MODEL}" in done.stdout


def test_a_present_model_with_other_content_fails(tmp_path: Path) -> None:
    done = _run(tmp_path, f"{MODEL}@sha256:{pin(BLOBS)}", BLOBS, present=REPUSHED)
    assert done.returncode == 1
    assert "does not match its pinned digest" in done.stderr


def test_a_model_without_a_library_manifest_is_named_as_such(tmp_path: Path) -> None:
    done = _run(tmp_path, f"user/coder:1.5b@sha256:{pin(BLOBS)}", BLOBS)
    assert done.returncode == 1
    assert "no stored manifest" in done.stderr


def test_a_malformed_pin_is_refused(tmp_path: Path) -> None:
    done = _run(tmp_path, f"{MODEL}@sha256:XYZ", BLOBS)
    assert done.returncode == 1
    assert "64 lowercase hex" in done.stderr


def test_an_unpinned_model_is_pulled_unchecked(tmp_path: Path) -> None:
    done = _run(tmp_path, MODEL, REPUSHED)
    assert done.returncode == 0, done.stderr
    assert "pinned:" not in done.stdout
