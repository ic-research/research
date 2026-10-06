from types import SimpleNamespace

import httpx
import pytest

from app.ingestion import pdf_fetch
from app.ingestion.arxiv import ArxivError, fetch_arxiv_pdf, parse_arxiv_id


def test_parse_arxiv_id_from_abs_url():
    assert parse_arxiv_id("https://arxiv.org/abs/1706.03762") == "1706.03762"


def test_parse_arxiv_id_from_pdf_url_with_suffix():
    assert parse_arxiv_id("https://arxiv.org/pdf/1706.03762.pdf") == "1706.03762"


def test_parse_arxiv_id_from_versioned_abs_url():
    assert parse_arxiv_id("https://arxiv.org/abs/1706.03762v7") == "1706.03762v7"


def test_parse_arxiv_id_from_bare_id_and_prefix():
    assert parse_arxiv_id("1706.03762") == "1706.03762"
    assert parse_arxiv_id("arxiv:1706.03762") == "1706.03762"


def test_parse_arxiv_id_from_old_style_id():
    assert parse_arxiv_id("https://arxiv.org/abs/hep-th/9901001") == "hep-th/9901001"


@pytest.mark.parametrize(
    "pasted, expected",
    [
        # The subject class isn't part of the id; arXiv's query API finds
        # no paper for math.GT/0309136, only for math/0309136.
        ("math.GT/0309136", "math/0309136"),
        ("arXiv:math.GT/0309136v2", "math/0309136v2"),
        ("https://arxiv.org/abs/math.GT/0309136", "math/0309136"),
        ("https://arxiv.org/pdf/cond-mat.mes-hall/0101001v1.pdf", "cond-mat/0101001v1"),
        ("q-bio.NC/0401001", "q-bio/0401001"),
        # Archives are lower-case; a shouted copy is the same paper.
        ("HEP-TH/9901001V2", "hep-th/9901001v2"),
    ],
)
def test_an_old_style_id_drops_its_subject_class(pasted, expected):
    assert parse_arxiv_id(pasted) == expected


@pytest.mark.parametrize(
    "pasted",
    ["math./0309136", "math.GT/030913", "math.G7/0309136", "math.GT.extra/0309136"],
)
def test_malformed_old_style_ids_are_rejected(pasted):
    assert parse_arxiv_id(pasted) is None


def test_parse_arxiv_id_rejects_non_arxiv_hosts():
    assert parse_arxiv_id("https://example.com/abs/1706.03762") is None
    assert parse_arxiv_id("https://example.com/paper.pdf") is None


def test_parse_arxiv_id_rejects_empty_and_noise():
    assert parse_arxiv_id("") is None
    assert parse_arxiv_id("not a paper") is None


# fetch_arxiv_pdf: the download now goes through the guarded fetcher
# (specs/009-arxiv-doi-import, T004). These pin down the behavior the
# upload dialog relies on — the title, the fallback name, and each error
# message — against mocked arXiv responses.

PDF = b"%PDF-1.5\n" + b"x" * 200
ATOM = b"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry><title>Attention Is All
    You Need</title></entry>
</feed>"""


async def public(host, port):
    return ["151.101.3.42"]


def arxiv_client(pdf_response, atom_response=None, requested=None):
    def handler(request):
        if requested is not None:
            requested.append(str(request.url))
        if request.url.host == "export.arxiv.org":
            return atom_response or httpx.Response(200, content=ATOM)
        return pdf_response(request)

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def test_fetch_returns_the_pdf_and_its_arxiv_title():
    requested: list[str] = []
    async with arxiv_client(lambda r: httpx.Response(200, content=PDF), requested=requested) as c:
        data, title = await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert data == PDF
    assert title == "Attention Is All You Need"
    assert "https://arxiv.org/pdf/1706.03762" in requested


async def test_fetch_follows_arxiv_redirect_to_the_versioned_pdf():
    def pdf(request):
        if request.url.path == "/pdf/1706.03762":
            return httpx.Response(301, headers={"location": "/pdf/1706.03762v7"})
        return httpx.Response(200, content=PDF)

    async with arxiv_client(pdf) as c:
        data, _ = await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert data == PDF


@pytest.mark.parametrize("status", [503, 406])  # 406: arXiv throttling
async def test_fetch_reports_no_title_when_the_title_lookup_fails(status):
    # The importer chooses the fallback name (T016).
    async with arxiv_client(
        lambda r: httpx.Response(200, content=PDF), atom_response=httpx.Response(status)
    ) as c:
        data, title = await fetch_arxiv_pdf("hep-th/9901001", client=c, resolve=public)
    assert data == PDF
    assert title is None


async def test_fetch_reports_a_failed_download():
    async with arxiv_client(lambda r: httpx.Response(404)) as c:
        with pytest.raises(ArxivError) as err:
            await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert (err.value.error, err.value.message) == (
        "download_failed",
        "Could not download that paper from arXiv.",
    )


async def test_fetch_reports_a_response_that_is_not_a_pdf():
    async with arxiv_client(lambda r: httpx.Response(200, content=b"<html>")) as c:
        with pytest.raises(ArxivError) as err:
            await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert (err.value.error, err.value.message) == (
        "download_failed",
        "That arXiv link did not return a PDF.",
    )


async def test_fetch_reports_a_network_failure_as_a_failed_download():
    def pdf(request):
        raise httpx.ConnectError("down", request=request)

    async with arxiv_client(pdf) as c:
        with pytest.raises(ArxivError) as err:
            await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert err.value.error == "download_failed"


async def test_fetch_reports_an_oversize_pdf(monkeypatch):
    monkeypatch.setattr(
        pdf_fetch, "get_settings", lambda: SimpleNamespace(max_document_size_bytes=100)
    )
    async with arxiv_client(lambda r: httpx.Response(200, content=PDF)) as c:
        with pytest.raises(ArxivError) as err:
            await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert (err.value.error, err.value.message) == (
        "file_too_large",
        "Document exceeds the 20MB limit.",
    )


async def test_the_arxiv_download_goes_through_the_address_guard():
    async def private(host, port):
        return ["10.0.0.7"]

    requested: list[str] = []
    async with arxiv_client(lambda r: httpx.Response(200, content=PDF), requested=requested) as c:
        with pytest.raises(ArxivError) as err:
            await fetch_arxiv_pdf("1706.03762", client=c, resolve=private)
    assert err.value.error == "download_failed"
    assert not any("/pdf/" in url for url in requested)


async def test_the_title_is_looked_up_without_the_version_suffix():
    # arXiv's query API rejects versioned ids with a 406.
    looked_up: list[str | None] = []

    def handler(request):
        if request.url.host == "export.arxiv.org":
            looked_up.append(request.url.params.get("id_list"))
            return httpx.Response(200, content=ATOM)
        return httpx.Response(200, content=PDF)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
        _, title = await fetch_arxiv_pdf("1706.03762v5", client=c, resolve=public)
    assert looked_up == ["1706.03762"]
    assert title == "Attention Is All You Need"


async def test_an_old_style_title_is_looked_up_without_the_subject_class():
    looked_up: list[str | None] = []
    downloaded: list[str] = []

    def handler(request):
        if request.url.host == "export.arxiv.org":
            looked_up.append(request.url.params.get("id_list"))
            return httpx.Response(200, content=ATOM)
        downloaded.append(request.url.path)
        return httpx.Response(200, content=PDF)

    arxiv_id = parse_arxiv_id("https://arxiv.org/abs/math.GT/0309136v2")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
        _, title = await fetch_arxiv_pdf(arxiv_id, client=c, resolve=public)
    assert looked_up == ["math/0309136"]
    assert downloaded == ["/pdf/math/0309136v2"]
    assert title == "Attention Is All You Need"


async def test_arxiv_errors_say_whether_arxiv_answered():
    # A DOI import falling back on a preprint relies on this (T009).
    def down(request):
        raise httpx.ConnectError("down", request=request)

    async with arxiv_client(down) as c:
        with pytest.raises(ArxivError) as unreachable:
            await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    async with arxiv_client(lambda r: httpx.Response(404)) as c:
        with pytest.raises(ArxivError) as missing:
            await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert unreachable.value.answered is False
    assert missing.value.answered is True


async def test_tex_in_the_arxiv_title_is_made_readable():
    atom = b"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Search for the decays
  $\\tau^-\\to \\Lambda\\pi^-$ at Belle II</title></entry></feed>"""
    async with arxiv_client(
        lambda r: httpx.Response(200, content=PDF), atom_response=httpx.Response(200, content=atom)
    ) as c:
        _, title = await fetch_arxiv_pdf("2407.05117", client=c, resolve=public)
    assert title == "Search for the decays τ⁻ → Λπ⁻ at Belle II"
