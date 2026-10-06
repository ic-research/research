"""Tests for app.ingestion.pdf_fetch.fetch_pdf — the guarded downloader for
PDF locations the app didn't choose (specs/009-arxiv-doi-import, T002/T003).
No network: HTTP goes through httpx.MockTransport and DNS through a fake
resolver, so each case pins down exactly which hosts would be contacted."""

import asyncio
from types import SimpleNamespace

import httpx
import pytest

from app.ingestion import pdf_fetch
from app.ingestion.pdf_fetch import MAX_REDIRECTS, PdfFetchError, fetch_pdf

PDF = b"%PDF-1.7\n" + b"x" * 200 + b"\n%%EOF"
PUBLIC = "93.184.216.34"


def fake_resolver(table: dict[str, list[str]]):
    async def resolve(host: str, port: int) -> list[str]:
        if host not in table:
            raise OSError(f"no such host {host}")
        return table[host]

    return resolve


def client_for(handler, requested: list[str]):
    def record(request: httpx.Request) -> httpx.Response:
        requested.append(str(request.url))
        return handler(request)

    return httpx.AsyncClient(transport=httpx.MockTransport(record))


async def fetch(url, handler, table=None, requested=None):
    requested = [] if requested is None else requested
    async with client_for(handler, requested) as client:
        return await fetch_pdf(
            url, client=client, resolve=fake_resolver(table or {"papers.example": [PUBLIC]})
        )


async def test_returns_the_pdf_from_a_public_https_host():
    assert (
        await fetch("https://papers.example/a.pdf", lambda r: httpx.Response(200, content=PDF))
        == PDF
    )


async def test_plain_http_is_refused_without_a_request():
    requested: list[str] = []
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "http://papers.example/a.pdf",
            lambda r: httpx.Response(200, content=PDF),
            requested=requested,
        )
    assert err.value.kind == "refused"
    assert requested == []


async def test_credentials_in_the_url_are_refused():
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://user:secret@papers.example/a.pdf", lambda r: httpx.Response(200, content=PDF)
        )
    assert err.value.kind == "refused"


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",  # loopback
        "10.0.0.5",  # private
        "172.18.0.3",  # private — docker's own network
        "192.168.1.10",  # private
        "169.254.169.254",  # link-local — cloud metadata endpoint
        "100.64.0.1",  # shared address space
        "0.0.0.0",  # unspecified
        "239.1.1.1",  # multicast
        "::1",  # IPv6 loopback
        "fe80::1",  # IPv6 link-local
        "fd00::1",  # IPv6 unique local
        "::ffff:127.0.0.1",  # IPv4-mapped loopback
    ],
)
async def test_non_public_addresses_are_refused_without_a_request(address):
    requested: list[str] = []
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf",
            lambda r: httpx.Response(200, content=PDF),
            table={"papers.example": [address]},
            requested=requested,
        )
    assert err.value.kind == "refused"
    assert requested == []


async def test_a_host_with_any_non_public_address_is_refused():
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf",
            lambda r: httpx.Response(200, content=PDF),
            table={"papers.example": [PUBLIC, "10.0.0.5"]},
        )
    assert err.value.kind == "refused"


async def test_a_redirect_from_a_public_host_to_a_private_one_is_refused():
    requested: list[str] = []

    def handler(request):
        if request.url.host == "papers.example":
            return httpx.Response(302, headers={"location": "https://intranet.example/secret.pdf"})
        return httpx.Response(200, content=PDF)

    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf",
            handler,
            table={"papers.example": [PUBLIC], "intranet.example": ["10.1.2.3"]},
            requested=requested,
        )
    assert err.value.kind == "refused"
    assert requested == ["https://papers.example/a.pdf"]  # the private host was never contacted


async def test_a_redirect_to_plain_http_is_refused():
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf",
            lambda r: httpx.Response(301, headers={"location": "http://papers.example/a.pdf"}),
        )
    assert err.value.kind == "refused"


async def test_relative_redirects_are_followed():
    def handler(request):
        if request.url.path == "/a":
            return httpx.Response(303, headers={"location": "/files/a.pdf"})
        return httpx.Response(200, content=PDF)

    requested: list[str] = []
    assert await fetch("https://papers.example/a", handler, requested=requested) == PDF
    assert requested == ["https://papers.example/a", "https://papers.example/files/a.pdf"]


async def test_redirect_loops_stop_after_the_limit():
    requested: list[str] = []
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a",
            lambda r: httpx.Response(302, headers={"location": "https://papers.example/a"}),
            requested=requested,
        )
    assert err.value.kind == "refused"
    assert len(requested) == MAX_REDIRECTS + 1


async def test_cookies_set_on_one_hop_are_not_sent_on_the_next():
    seen_cookies: list[str | None] = []

    def handler(request):
        seen_cookies.append(request.headers.get("cookie"))
        if request.url.path == "/a":
            return httpx.Response(
                302, headers={"location": "/b.pdf", "set-cookie": "session=abc; Path=/"}
            )
        return httpx.Response(200, content=PDF)

    assert await fetch("https://papers.example/a", handler) == PDF
    assert seen_cookies == [None, None]


async def test_a_web_page_in_place_of_the_pdf_is_rejected_as_answered():
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf",
            lambda r: httpx.Response(200, content=b"<!doctype html><title>Sign in</title>"),
        )
    assert err.value.kind == "not_pdf"
    assert err.value.answered is True


async def test_a_large_web_page_is_abandoned_after_its_first_chunk():
    pulled = {"chunks": 0}

    async def html_stream():
        for _ in range(1000):
            pulled["chunks"] += 1
            yield b"<html>" + b" " * 1000

    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf", lambda r: httpx.Response(200, content=html_stream())
        )
    assert err.value.kind == "not_pdf"
    assert pulled["chunks"] < 5


async def test_a_paywall_status_is_answered_not_a_pdf():
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf", lambda r: httpx.Response(403, content=b"Forbidden")
        )
    assert err.value.kind == "not_pdf"
    assert err.value.answered is True


async def test_a_server_error_counts_as_unreachable():
    with pytest.raises(PdfFetchError) as err:
        await fetch("https://papers.example/a.pdf", lambda r: httpx.Response(503))
    assert err.value.kind == "unreachable"
    assert err.value.answered is False


async def test_a_network_failure_counts_as_unreachable():
    def handler(request):
        raise httpx.ConnectError("connection refused", request=request)

    with pytest.raises(PdfFetchError) as err:
        await fetch("https://papers.example/a.pdf", handler)
    assert err.value.kind == "unreachable"


async def test_a_host_that_does_not_resolve_counts_as_unreachable():
    with pytest.raises(PdfFetchError) as err:
        await fetch("https://nowhere.example/a.pdf", lambda r: httpx.Response(200, content=PDF))
    assert err.value.kind == "unreachable"


@pytest.fixture
def small_size_cap(monkeypatch):
    monkeypatch.setattr(
        pdf_fetch, "get_settings", lambda: SimpleNamespace(max_document_size_bytes=1000)
    )


async def test_a_declared_oversize_body_is_refused_before_reading(small_size_cap):
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf", lambda r: httpx.Response(200, content=PDF + b"x" * 2000)
        )
    assert err.value.kind == "too_large"


async def test_an_undeclared_oversize_stream_is_stopped_mid_download(small_size_cap):
    pulled = {"chunks": 0}

    async def pdf_stream():
        yield PDF[:100]
        for _ in range(100):
            pulled["chunks"] += 1
            yield b"x" * 500

    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf", lambda r: httpx.Response(200, content=pdf_stream())
        )
    assert err.value.kind == "too_large"
    assert pulled["chunks"] < 5


async def test_the_default_client_ignores_proxy_and_netrc_settings(monkeypatch):
    created: dict = {}
    real_client = httpx.AsyncClient

    def capture(**kwargs):
        created.update(kwargs)
        return real_client(
            transport=httpx.MockTransport(lambda r: httpx.Response(200, content=PDF)), **kwargs
        )

    monkeypatch.setattr(pdf_fetch.httpx, "AsyncClient", capture)
    assert (
        await fetch_pdf(
            "https://papers.example/a.pdf", resolve=fake_resolver({"papers.example": [PUBLIC]})
        )
        == PDF
    )
    assert created["trust_env"] is False


class Trickle(httpx.AsyncByteStream):
    """A server sending a byte now and then: each read is quick, so httpx's
    per-read timeout never fires. It ends after about 2s (a real one might
    take hours), so without the time limit the download succeeds and the
    test fails rather than hangs."""

    async def __aiter__(self):
        yield b"%PDF-1.7\n"
        for _ in range(100):
            await asyncio.sleep(0.02)
            yield b"x"


async def test_a_trickling_download_is_abandoned_after_its_time(monkeypatch):
    monkeypatch.setattr(pdf_fetch, "DOWNLOAD_SECONDS", 0.2)
    started = asyncio.get_running_loop().time()
    with pytest.raises(PdfFetchError) as err:
        await fetch(
            "https://papers.example/a.pdf",
            lambda r: httpx.Response(200, stream=Trickle()),
        )
    assert asyncio.get_running_loop().time() - started < 2
    # Worth retrying later: the source didn't refuse, it was just slow.
    assert err.value.kind == "unreachable"
    assert not err.value.answered


async def test_the_time_limit_covers_every_redirect_hop(monkeypatch):
    monkeypatch.setattr(pdf_fetch, "DOWNLOAD_SECONDS", 0.2)

    async def slow_resolve(host, port):
        await asyncio.sleep(0.08)  # each hop's address check is slow
        return [PUBLIC]

    def handler(request):
        if request.url.path == "/a.pdf":
            return httpx.Response(302, headers={"location": "/b.pdf"})
        if request.url.path == "/b.pdf":
            return httpx.Response(302, headers={"location": "/c.pdf"})
        return httpx.Response(200, content=PDF)

    async with client_for(handler, []) as client:
        with pytest.raises(PdfFetchError) as err:
            await fetch_pdf("https://papers.example/a.pdf", client=client, resolve=slow_resolve)
    assert err.value.kind == "unreachable"
