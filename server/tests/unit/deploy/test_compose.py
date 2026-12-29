"""Keep deploy/docker-compose.yml, deploy/env/.env.example and the hardening rules in step."""

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[4]
DEPLOY = ROOT / "deploy"
COMPOSE: dict[str, Any] = yaml.safe_load((DEPLOY / "docker-compose.yml").read_text("utf-8"))
SERVICES: dict[str, dict[str, Any]] = COMPOSE["services"]
NETWORKS: dict[str, dict[str, Any]] = COMPOSE["networks"]
ENV_EXAMPLE = (DEPLOY / "env" / ".env.example").read_text("utf-8")

# Images without a shell or HTTP client, and one-shot jobs, cannot have a healthcheck.
NO_HEALTHCHECK = {"otel-collector", "migrate"}
# Images whose default user is already non-root (checked when the image was pinned).
NON_ROOT_BY_IMAGE = {"otel-collector", "prometheus", "grafana"}
# The only services allowed on networks with a route outside the stack.
OPEN_NETWORK_MEMBERS = {
    "ui": {"prometheus", "grafana"},
    "edge": {"edge"},
}
# Stores and the backend are reached only from inside the stack.
NO_PORTS = {"postgres", "redis", "backend", "migrate"}
PINNED_IMAGE = re.compile(r"^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$")


def dockerfile(name: str) -> str:
    """The Dockerfile of a service whose image the stack builds."""
    build = SERVICES[name]["build"]
    path = DEPLOY / str(build["context"]) / str(build["dockerfile"])
    return path.read_text("utf-8")


def base_images(name: str) -> list[str]:
    """What the build pulls: every `FROM` that is not an earlier stage, with its ARG."""
    text = dockerfile(name)
    args = dict(re.findall(r"^ARG (\w+)=(\S+)$", text, re.MULTILINE))
    stages = re.findall(r"^FROM (\S+) AS (\w+)$", text, re.MULTILINE)
    assert len(stages) == len(re.findall(r"^\s*FROM\s", text, re.MULTILINE | re.IGNORECASE))
    names = {stage for _, stage in stages}
    return [args.get(source.strip("${}"), source) for source, _ in stages if source not in names]


def compose_variables() -> set[str]:
    text = (DEPLOY / "docker-compose.yml").read_text("utf-8")
    return set(re.findall(r"(?<!\$)\$\{([A-Z0-9_]+)", text))


def example_variables() -> set[str]:
    return set(re.findall(r"^([A-Z0-9_]+)=", ENV_EXAMPLE, re.MULTILINE))


def test_env_example_matches_compose_variables() -> None:
    assert compose_variables() == example_variables()


@pytest.mark.parametrize("name", sorted(SERVICES))
def test_service_is_hardened(name: str) -> None:
    service = SERVICES[name]
    if service.get("image") == SERVICES["backend"]["image"]:
        service = {**SERVICES["backend"], **service}  # runs the backend's built image
    if "build" in service:
        images = base_images("backend" if name == "migrate" else name)
        assert images, "built images start from a pinned base image"
        assert all(PINNED_IMAGE.match(image) for image in images), images
    else:
        assert PINNED_IMAGE.match(service["image"]), "image must be pinned by tag and digest"
    assert service["read_only"] is True
    assert service["cap_drop"] == ["ALL"]
    assert "cap_add" not in service
    assert "no-new-privileges:true" in service["security_opt"]
    assert service["mem_limit"]
    if name not in NO_HEALTHCHECK:
        assert "test" in service["healthcheck"]


@pytest.mark.parametrize("name", sorted(SERVICES))
def test_service_runs_as_non_root(name: str) -> None:
    if name in NON_ROOT_BY_IMAGE:
        assert "user" not in SERVICES[name]
        return
    user = str(SERVICES[name]["user"])
    assert not user.startswith(("0", "root")), user


@pytest.mark.parametrize("name", sorted(SERVICES))
def test_published_ports_bind_to_loopback_only(name: str) -> None:
    ports = SERVICES[name].get("ports", [])
    if name in NO_PORTS:
        assert ports == []
    for port in ports:
        assert str(port).startswith("127.0.0.1:"), port


@pytest.mark.parametrize("name", sorted(SERVICES))
def test_only_allowed_services_join_networks_with_outside_access(name: str) -> None:
    for network in SERVICES[name]["networks"]:
        if not NETWORKS[network].get("internal"):
            assert name in OPEN_NETWORK_MEMBERS.get(network, set()), (name, network)


def test_collector_debug_exporter_logs_no_span_contents() -> None:
    collector = yaml.safe_load((DEPLOY / "otel" / "collector.yaml").read_text("utf-8"))
    assert collector["exporters"]["debug"]["verbosity"] == "basic"


def test_default_memory_budget_stays_small() -> None:
    # One-shot jobs are left out: the migration finishes before the backend starts.
    units = {"m": 1, "g": 1024}
    default = [s for s in SERVICES.values() if "profiles" not in s and s.get("restart") != "no"]
    total = sum(int(s["mem_limit"][:-1]) * units[s["mem_limit"][-1]] for s in default)
    # The hub stays small next to the IDE and the Claude Code sessions it runs.
    assert total <= 1024, f"{total} MiB"


# --- TLS with the local dev CA (ADR-0036) -------------------------------------------
# Services that terminate TLS, each with its own certificate directory.
TLS_SERVERS = {"edge", "backend", "postgres", "redis"}
# Services that only verify servers and get the CA certificate alone.
TLS_CLIENTS_ONLY = {"migrate", "prometheus"}


def _sources(service: dict[str, Any]) -> list[str]:
    return [v if isinstance(v, str) else v["source"] for v in service.get("volumes", [])]


@pytest.mark.parametrize("name", sorted(SERVICES))
def test_services_get_only_their_own_certificate(name: str) -> None:
    mounts = [v for v in SERVICES[name].get("volumes", []) if isinstance(v, dict)]
    mounts = [m for m in mounts if m["type"] == "bind"]
    if name in TLS_SERVERS:
        expected = f"./certs/{name}"
    elif name in TLS_CLIENTS_ONLY:
        expected = "./certs/ca.crt"
    else:
        assert mounts == []
        return
    assert [m["source"] for m in mounts if m["type"] == "bind"] == [expected]
    (mount,) = mounts
    assert mount["read_only"] is True
    # Linux: a missing dev CA fails the start. Docker Desktop creates an empty folder
    # instead, and the services then stop on the missing files (local-dev runbook).
    assert mount["bind"]["create_host_path"] is False
    assert not any("ca.key" in source for source in _sources(SERVICES[name]))


@pytest.mark.parametrize("name", ["backend", "migrate"])
def test_store_clients_verify_against_the_dev_ca(name: str) -> None:
    assert SERVICES[name]["environment"]["TLS_CA_FILE"] == "/certs/ca.crt"


def test_stores_have_no_plaintext_listener() -> None:
    docker = DEPLOY / "docker"
    redis = (docker / "redis" / "entrypoint.sh").read_text("utf-8")
    assert re.search(r"^port 0$", redis, re.MULTILINE)
    assert "tls-port 6379" in redis
    hba = (docker / "postgres" / "pg_hba.conf").read_text("utf-8").splitlines()
    rules = [line.split() for line in hba if line and not line.startswith("#")]
    assert {r[0] for r in rules} == {"local", "hostssl", "hostnossl"}
    assert rules[-1] == ["hostnossl", "all", "all", "all", "reject"]
    assert "ssl=on" in SERVICES["postgres"]["command"]
    assert "hba_file=/opt/xype/pg_hba.conf" in SERVICES["postgres"]["command"]


def test_edge_and_backend_serve_https_only() -> None:
    nginx = (DEPLOY / "docker" / "edge" / "nginx.conf").read_text("utf-8")
    assert re.findall(r"^\s*listen\s+(.+);", nginx, re.MULTILINE) == ["8443 ssl"]
    assert "proxy_ssl_verify on;" in nginx
    assert "http://" not in nginx
    assert SERVICES["edge"]["ports"] == ["127.0.0.1:${BACKEND_PORT:-8000}:8443"]
    assert '"--ssl-certfile", "/certs/tls.crt"' in dockerfile("backend")
    for name in ("backend", "edge"):
        assert "https://127.0.0.1" in " ".join(SERVICES[name]["healthcheck"]["test"])


def test_the_dashboard_is_built_with_the_repository_node_version() -> None:
    version = (ROOT / ".nvmrc").read_text("utf-8").strip()
    assert base_images("edge")[0].startswith(f"node:{version}-")


def test_the_edge_build_gets_only_the_dashboard() -> None:
    ignore = DEPLOY / "docker" / "edge" / "Dockerfile.dockerignore"
    rules = [r for r in ignore.read_text("utf-8").splitlines() if r and not r.startswith("#")]
    allowed = [rule for rule in rules if rule.startswith("!")]
    # A new entry here is a decision: the context is the whole repository.
    assert set(allowed) == {
        "!package.json",
        "!package-lock.json",
        "!tsconfig.base.json",
        "!clients/*/package.json",
        "!packages/*/package.json",
        "!clients/webview-ui/index.html",
        "!clients/webview-ui/tsconfig.json",
        "!clients/webview-ui/vite.config.ts",
        "!clients/webview-ui/src/",
        "!packages/config/src/",
        "!packages/design-tokens/assets/",
        "!packages/design-tokens/src/",
    }
    # Everything is out first, and what must stay out comes last, so no `!` undoes it.
    assert rules[: len(allowed) + 1] == ["*", *allowed]
    assert {"**/.env", "**/.env.*", "**/*.key", "**/*.pem"} <= set(rules[len(allowed) + 1 :])


def test_prometheus_scrapes_the_backend_over_verified_https() -> None:
    config = yaml.safe_load((DEPLOY / "prometheus" / "prometheus.yml").read_text("utf-8"))
    (job,) = [j for j in config["scrape_configs"] if j["job_name"] == "backend"]
    assert job["scheme"] == "https"
    assert job["tls_config"] == {"ca_file": "/etc/prometheus/ca.crt", "server_name": "backend"}
