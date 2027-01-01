"""The edge proxy, built and configured as in deploy/docker-compose.yml: it serves the
dashboard on the API's own origin and lets nothing else out (ADR-0034, ADR-0051)."""

import re
import socket
import ssl
from collections.abc import Iterator

import httpx
import pytest
from support import containers
from support.tls import ca_file

pytestmark = pytest.mark.integration

ASSET = re.compile(r'(?:src|href)="\./(assets/[^"]+)"')


@pytest.fixture(scope="module")
def edge() -> Iterator[httpx.Client]:
    with containers.edge() as container:
        host, port = container.get_container_host_ip(), container.get_exposed_port(8443)
        trust = ssl.create_default_context(cafile=str(ca_file()))
        # nginx opens its port just after the image reports that it is ready.
        transport = httpx.HTTPTransport(verify=trust, retries=5)
        with httpx.Client(base_url=f"https://{host}:{port}", transport=transport) as client:
            yield client


def assert_safe(response: httpx.Response) -> None:
    policy = response.headers["content-security-policy"]
    assert policy.startswith("default-src 'none'; ")
    assert policy.endswith("; frame-ancestors 'none'")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "no-referrer"


def test_the_page_is_checked_again_on_every_load(edge: httpx.Client) -> None:
    page = edge.get("/")
    assert page.status_code == httpx.codes.OK
    assert page.headers["content-type"] == "text/html"
    assert page.headers["cache-control"] == "no-cache"
    assert '<div id="root">' in page.text
    assert_safe(page)


def test_every_file_of_the_page_has_its_type_and_is_cached(edge: httpx.Client) -> None:
    types = {}
    for file in ASSET.findall(edge.get("/").text):
        answer = edge.get(f"/{file}")
        assert answer.status_code == httpx.codes.OK, file
        assert answer.headers["cache-control"] == "max-age=31536000"
        assert_safe(answer)
        types[file.rsplit(".", 1)[1]] = answer.headers["content-type"]
    assert types == {"js": "application/javascript", "css": "text/css", "png": "image/png"}


@pytest.mark.parametrize(
    "path",
    ["/readyz", "/metrics", "/index.html", "/board", "/assets/", "/assets/gone.js", "/api/v2/jobs"],
)
def test_everything_else_is_not_found(edge: httpx.Client, path: str) -> None:
    answer = edge.get(path)
    assert answer.status_code == httpx.codes.NOT_FOUND
    assert "cache-control" not in answer.headers
    assert_safe(answer)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/healthz"),
        ("GET", "/api/v1/board"),
        ("GET", "/api/v1/stream"),
        ("POST", "/api/v1/auth/token"),
        ("POST", "/api/v1/auth/refresh"),
        ("POST", "/api/v1/webhooks/jira/1"),
    ],
)
def test_the_api_still_goes_to_the_backend(edge: httpx.Client, method: str, path: str) -> None:
    # No backend runs here: 502 means that the proxy tried it.
    answer = edge.request(method, path)
    assert answer.status_code == httpx.codes.BAD_GATEWAY
    assert_safe(answer)


def test_a_body_over_the_api_limit_is_refused_like_the_backend_does(edge: httpx.Client) -> None:
    limit = 128 * 1024
    within = edge.post("/api/v1/events", content=b"x" * limit)
    assert within.status_code == httpx.codes.BAD_GATEWAY
    over = edge.post("/api/v1/events", content=b"x" * (limit + 1))
    assert over.status_code == httpx.codes.REQUEST_ENTITY_TOO_LARGE
    assert over.json() == {"error": "body_too_large"}
    assert_safe(over)


def test_too_many_sign_ins_are_refused_like_the_backend_does(edge: httpx.Client) -> None:
    answers = [edge.post("/api/v1/auth/token") for _ in range(20)]
    refused = [a for a in answers if a.status_code == httpx.codes.TOO_MANY_REQUESTS]
    assert refused
    assert refused[0].json() == {"error": "rate_limited"}
    assert refused[0].headers["retry-after"] == "2"


def test_a_burst_of_webhooks_passes_and_a_flood_does_not(edge: httpx.Client) -> None:
    """Jira sends one for each ticket of a bulk edit, from a few addresses."""
    answers = [edge.post("/api/v1/webhooks/jira/1") for _ in range(60)]
    assert {answer.status_code for answer in answers} == {httpx.codes.BAD_GATEWAY}
    flood = (edge.post("/api/v1/webhooks/jira/1") for _ in range(2000))
    refused = next(a for a in flood if a.status_code != httpx.codes.BAD_GATEWAY)
    assert refused.status_code == httpx.codes.TOO_MANY_REQUESTS
    assert refused.json() == {"error": "rate_limited"}


def test_browsers_get_http_2(edge: httpx.Client) -> None:
    trust = ssl.create_default_context(cafile=str(ca_file()))
    trust.set_alpn_protocols(["h2", "http/1.1"])
    host, port = edge.base_url.host, edge.base_url.port
    with (
        socket.create_connection((host, port), timeout=10) as plain,
        trust.wrap_socket(plain, server_hostname=host) as connection,
    ):
        assert connection.selected_alpn_protocol() == "h2"
