#!/bin/sh
# Starts a private Ollama server on 127.0.0.1, pulls every model in
# OLLAMA_PULL_MODELS (space-separated) into the shared volume, then stops.
# Models already on the volume are skipped, so a start without internet works once
# they are present; set OLLAMA_REFRESH=1 to re-pull them. Cloud models (paid
# remote inference) are refused. Compose invokes this script through `sh`.
#
# An entry may pin its content: `name:tag@sha256:<64 hex>` is the SHA-256 of the blob
# digests the tag's manifest names (weights, template, parameters, licence and config),
# sorted, one per line. Ollama checks every blob against its manifest; this checks the
# manifest against the pin, so a re-pushed tag fails here instead of silently changing
# the model. Library models only (`name:tag`).
set -eu

: "${OLLAMA_PULL_MODELS:?OLLAMA_PULL_MODELS must be set}"

for entry in $OLLAMA_PULL_MODELS; do
    case "$entry" in
        *cloud*)
            echo "error: cloud model '$entry' is not allowed (paid remote inference)" >&2
            exit 1
            ;;
    esac
done

# The stored manifest of a library model `name:tag`.
manifest() {
    echo "${OLLAMA_MODELS:-/root/.ollama/models}/manifests/registry.ollama.ai/library/${1%%:*}/${1#*:}"
}

# Fails unless the model's manifest names the pinned model layer.
check_pin() {
    model=$1
    pin=$2
    if [ "${#pin}" -ne 64 ] || [ -n "$(printf '%s' "$pin" | tr -d '0-9a-f')" ]; then
        echo "error: the pin of $model is not 64 lowercase hex digits" >&2
        exit 1
    fi
    file=$(manifest "$model")
    if [ ! -f "$file" ]; then
        echo "error: no stored manifest for $model (library name:tag only)" >&2
        exit 1
    fi
    # Relies on the pinned image writing digests as "digest":"sha256:<hex>".
    content=$(grep -o '"digest":"sha256:[0-9a-f]*"' "$file" | sort | sha256sum | cut -c1-64)
    if [ "$content" != "$pin" ]; then
        echo "error: $model does not match its pinned digest" >&2
        exit 1
    fi
    echo "pinned: $model"
}

ollama serve &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT

tries=0
until ollama list >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -gt 30 ]; then
        echo "error: ollama server did not start" >&2
        exit 1
    fi
    sleep 1
done

for entry in $OLLAMA_PULL_MODELS; do
    model=${entry%%@*}
    if [ "${OLLAMA_REFRESH:-0}" != "1" ] && ollama show "$model" >/dev/null 2>&1; then
        echo "present: $model"
    else
        echo "pulling $model"
        ollama pull "$model"
    fi
    case "$entry" in
        *@sha256:*) check_pin "$model" "${entry#*@sha256:}" ;;
    esac
done
ollama list
