"""Testcontainers for the stores and the edge proxy, configured as deploy/docker-compose.yml
runs them: the compose file's images, users, entrypoints, commands, tmpfs mounts and
bind-mounted scripts and configuration (TLS-only listeners), with certificates from a
throwaway dev CA instead of deploy/certs/ (ADR-0036). Named data volumes are left out:
tests start empty.
"""

import re
import subprocess
from pathlib import Path
from typing import Any

import yaml
from testcontainers.core.container import DockerContainer
from testcontainers.core.wait_strategies import LogMessageWaitStrategy

from support.tls import certs_dir

DEPLOY = Path(__file__).resolve().parents[3] / "deploy"
COMPOSE: dict[str, Any] = yaml.safe_load(  # reason: parsed YAML
    (DEPLOY / "docker-compose.yml").read_text("utf-8")
)
SERVICES: dict[str, dict[str, Any]] = COMPOSE["services"]  # reason: parsed YAML
STARTUP_SECONDS = 120
INITDB = "/docker-entrypoint-initdb.d"


def _mounts(name: str, *, skip: set[str]) -> dict[Path, str]:
    """The service's bind mounts: the repo's ./docker files, and its certificate folder."""
    mounts: dict[Path, str] = {}
    for volume in SERVICES[name].get("volumes", []):
        if isinstance(volume, dict):  # a dev CA bind mount: ./certs/<path>
            relative = Path(volume["source"]).relative_to("certs")
            mounts[certs_dir() / relative] = volume["target"]
            continue
        source, target, *_ = volume.split(":")
        if source.startswith("./") and target not in skip:
            mounts[(DEPLOY / source).resolve()] = target
    return mounts


def _service(
    name: str,
    *,
    skip: set[str] | None = None,
    image: str | None = None,
    **docker_options: Any,  # reason: passed on to the Docker SDK
) -> DockerContainer:
    service = SERVICES[name]
    # One call: `with_kwargs` replaces earlier keyword arguments.
    container = DockerContainer(image or service["image"]).with_kwargs(
        user=service["user"],
        entrypoint=service.get("entrypoint"),
        cap_drop=["ALL"],
        security_opt=["no-new-privileges:true"],
        **({"hostname": service["hostname"]} if "hostname" in service else {}),
        **docker_options,
    )
    for entry in service.get("tmpfs", []):
        path, _, options = entry.partition(":")
        # The "size" argument is passed to Docker as the tmpfs options string.
        container = container.with_tmpfs_mount(path, options or None)
    for host, target in _mounts(name, skip=skip or set()).items():
        container = container.with_volume_mapping(str(host), target, "ro")
    if "command" in service:
        container = container.with_command(service["command"])
    return container


def _ready(
    container: DockerContainer, port: int, message: str | re.Pattern[str]
) -> DockerContainer:
    wait = LogMessageWaitStrategy(message).with_startup_timeout(STARTUP_SECONDS)
    return container.with_exposed_ports(port).waiting_for(wait)


def postgres(env: dict[str, str], *, initdb: bool = False) -> DockerContainer:
    """Port 5432, TLS only. `env` sets the POSTGRES_* variables of the image; `initdb`
    runs the compose file's role setup."""
    container = _service("postgres", skip=set() if initdb else {INITDB}).with_envs(**env)
    # Only the real server listens on TCP; the temporary initialisation server, which
    # also reports "ready", listens on the socket only.
    ready = re.compile(r"listening on IPv4 address.*ready to accept connections", re.DOTALL)
    return _ready(container, 5432, ready)


def redis(env: dict[str, str]) -> DockerContainer:
    """Port 6379, TLS only, the cache. `env` sets REDIS_PASSWORD and the backend's ACL
    user."""
    container = _service("redis").with_envs(**env)
    return _ready(container, 6379, "Ready to accept connections tls")


def edge() -> DockerContainer:
    """Port 8443, TLS only: the edge proxy with the dashboard, built as compose builds it.
    `backend` resolves to the container itself, where nothing listens, so a request that
    the proxy forwards gets a 502."""
    build, image = SERVICES["edge"]["build"], "xype-edge:test"
    # The CLI, because the SDK's builder does not read Dockerfile.dockerignore.
    subprocess.run(  # noqa: S603 - fixed arguments
        ["docker", "build", "--quiet", "--tag", image, "--file", build["dockerfile"], "."],  # noqa: S607
        cwd=DEPLOY / build["context"],
        check=True,
        timeout=600,
    )
    container = _service("edge", image=image, read_only=True, extra_hosts={"backend": "127.0.0.1"})
    return _ready(container, 8443, "ready for start up")
