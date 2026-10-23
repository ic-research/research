from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from app.ingestion import pdf_fetch
from app.ingestion.arxiv import (
    LOOKUP_BATCH,
    ArxivDetails,
    ArxivError,
    fetch_arxiv_pdf,
    lookup_arxiv_details,
    parse_arxiv_id,
)

FIXTURES = Path(__file__).parents[1] / "fixtures" / "arxiv"
# Recorded from arXiv's query API on 2026-10-06 (abstracts removed):
# id_list=1706.03762,hep-th/9901001, and a batch with one malformed id.
TWO_PAPERS = (FIXTURES / "two_papers.xml").read_bytes()
MALFORMED_ID_ERROR = (FIXTURES / "malformed_id_error.xml").read_bytes()


def feed(*entries: dict) -> bytes:
    """A query-API response in arXiv's format, for cases no recording has."""
    body = ""
    for entry in entries:
        authors = "".join(f"<author><name>{n}</name></author>" for n in entry.get("authors", []))
        published = f"<published>{entry['published']}</published>" if "published" in entry else ""
        body += (
            f"<entry><id>http://arxiv.org/abs/{entry['id']}</id>"
            f"<title>{entry.get('title', 'A title')}</title>{published}{authors}</entry>"
        )
    return (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<feed xmlns="http://www.w3.org/2005/Atom">' + body.encode() + b"</feed>"
    )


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
ATOM = TWO_PAPERS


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
        data, details = await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    assert data == PDF
    assert details.title == "Attention Is All You Need"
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
        data, details = await fetch_arxiv_pdf("hep-th/9901001", client=c, resolve=public)
    assert data == PDF
    # Unknown, not "none listed": the paper stays eligible for a later lookup.
    assert details == ArxivDetails(title=None, authors=None, year=None)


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
        _, details = await fetch_arxiv_pdf("1706.03762v5", client=c, resolve=public)
    assert looked_up == ["1706.03762"]
    assert details.title == "Attention Is All You Need"


async def test_an_old_style_title_is_looked_up_without_the_subject_class():
    looked_up: list[str | None] = []
    downloaded: list[str] = []

    def handler(request):
        if request.url.host == "export.arxiv.org":
            looked_up.append(request.url.params.get("id_list"))
            return httpx.Response(
                200, content=feed({"id": "math/0309136v1", "title": "Regular points"})
            )
        downloaded.append(request.url.path)
        return httpx.Response(200, content=PDF)

    arxiv_id = parse_arxiv_id("https://arxiv.org/abs/math.GT/0309136v2")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
        _, details = await fetch_arxiv_pdf(arxiv_id, client=c, resolve=public)
    assert looked_up == ["math/0309136"]
    assert downloaded == ["/pdf/math/0309136v2"]
    assert details.title == "Regular points"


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
<feed xmlns="http://www.w3.org/2005/Atom"><entry>
  <id>http://arxiv.org/abs/2407.05117v2</id><title>Search for the decays
  $\\tau^-\\to \\Lambda\\pi^-$ at Belle II</title></entry></feed>"""
    async with arxiv_client(
        lambda r: httpx.Response(200, content=PDF), atom_response=httpx.Response(200, content=atom)
    ) as c:
        _, details = await fetch_arxiv_pdf("2407.05117", client=c, resolve=public)
    assert details.title == "Search for the decays τ⁻ → Λπ⁻ at Belle II"


# Authors and year (specs/011-author-year-citations, T004).


async def test_the_download_comes_with_authors_in_order_and_the_first_versions_year():
    async with arxiv_client(lambda r: httpx.Response(200, content=PDF)) as c:
        _, details = await fetch_arxiv_pdf("1706.03762v7", client=c, resolve=public)
    assert details.title == "Attention Is All You Need"
    assert details.authors == [
        {"family": "Vaswani", "given": "Ashish"},
        {"family": "Shazeer", "given": "Noam"},
        {"family": "Parmar", "given": "Niki"},
        {"family": "Uszkoreit", "given": "Jakob"},
        {"family": "Jones", "given": "Llion"},
        {"family": "Gomez", "given": "Aidan N."},
        {"family": "Kaiser", "given": "Lukasz"},
        {"family": "Polosukhin", "given": "Illia"},
    ]
    # v1 was published in 2017; the recording's latest version is from 2023.
    assert b"<updated>2023-08-02" in TWO_PAPERS
    assert details.year == 2017


async def test_an_entry_with_no_authors_or_date_is_answered_but_empty():
    atom = feed({"id": "1706.03762v1", "title": "Bare"})
    async with arxiv_client(
        lambda r: httpx.Response(200, content=PDF), atom_response=httpx.Response(200, content=atom)
    ) as c:
        _, details = await fetch_arxiv_pdf("1706.03762", client=c, resolve=public)
    # [] (answered, none listed), not None (unknown).
    # Answered without an abstract or a journal reference: "" for both.
    assert details == ArxivDetails(title="Bare", authors=[], year=None, abstract="", venue="")


def lookup_client(respond, requests: list[httpx.Request]):
    def handler(request):
        requests.append(request)
        return respond(request)

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def test_a_batch_lookup_asks_once_for_every_paper():
    requests: list[httpx.Request] = []
    async with lookup_client(lambda r: httpx.Response(200, content=TWO_PAPERS), requests) as c:
        found = await lookup_arxiv_details(["1706.03762v5", "hep-th/9901001"], client=c)

    assert len(requests) == 1
    assert requests[0].url.params["id_list"] == "1706.03762,hep-th/9901001"
    # arXiv's default of 10 results would cut a larger batch short.
    assert requests[0].url.params["max_results"] == "2"
    assert set(found) == {"1706.03762", "hep-th/9901001"}
    assert found["hep-th/9901001"] == ArxivDetails(
        title="String Junctions and Their Duals in Heterotic String Theory",
        authors=[{"family": "Imamura", "given": "Yosuke"}],
        year=1999,
        # The recorded entry's <summary> and <arxiv:journal_ref> (spec 014).
        abstract="(abstract removed from fixture)",
        venue="Prog.Theor.Phys.101:1155-1164,1999",
    )
    assert found["1706.03762"].year == 2017


async def test_a_paper_arxiv_doesnt_know_is_left_out():
    only_one = feed(
        {"id": "1706.03762v7", "authors": ["Ashish Vaswani"], "published": "2017-06-12T17:57:34Z"}
    )
    async with lookup_client(lambda r: httpx.Response(200, content=only_one), []) as c:
        found = await lookup_arxiv_details(["1706.03762", "2999.99999"], client=c)
    assert list(found) == ["1706.03762"]


async def test_a_rejected_batch_is_no_answer_not_no_authors():
    # Recorded: one malformed id, and arXiv answers 200 with only an error
    # entry, dropping every other paper in the batch.
    async with lookup_client(lambda r: httpx.Response(200, content=MALFORMED_ID_ERROR), []) as c:
        assert await lookup_arxiv_details(["1706.03762"], client=c) is None


async def test_ids_that_dont_parse_are_never_sent():
    requests: list[httpx.Request] = []
    async with lookup_client(lambda r: httpx.Response(200, content=TWO_PAPERS), requests) as c:
        await lookup_arxiv_details(["not-an-id", "1706.03762", "1706.03762v2"], client=c)
        assert await lookup_arxiv_details(["not-an-id", ""], client=c) == {}
    # Sent once and unversioned, never the unparsable ids; with nothing to
    # ask, no request at all.
    assert [r.url.params["id_list"] for r in requests] == ["1706.03762"]


@pytest.mark.parametrize(
    "respond",
    [
        lambda r: httpx.Response(406),  # throttling
        lambda r: httpx.Response(503),
        lambda r: httpx.Response(200, content=b"<html>not a feed"),
    ],
    ids=["throttled", "server error", "not a feed"],
)
async def test_an_unanswered_lookup_is_none(respond):
    async with lookup_client(respond, []) as c:
        assert await lookup_arxiv_details(["1706.03762"], client=c) is None


async def test_a_network_failure_is_none():
    def down(request):
        raise httpx.ConnectError("down", request=request)

    async with lookup_client(down, []) as c:
        assert await lookup_arxiv_details(["1706.03762"], client=c) is None


async def test_large_lookups_go_in_batches_and_any_failure_fails_them_all():
    ids = [f"2401.{n:05d}" for n in range(LOOKUP_BATCH * 2 + 50)]
    requests: list[httpx.Request] = []
    fail_third = False

    def respond(request):
        if fail_third and len(requests) == 3:
            return httpx.Response(503)
        asked = request.url.params["id_list"].split(",")
        return httpx.Response(200, content=feed(*({"id": f"{i}v1"} for i in asked)))

    async with lookup_client(respond, requests) as c:
        found = await lookup_arxiv_details(ids, client=c)
    assert [len(r.url.params["id_list"].split(",")) for r in requests] == [100, 100, 50]
    assert [r.url.params["max_results"] for r in requests] == ["100", "100", "50"]
    assert set(found) == set(ids)

    # A partial answer would store some papers as "none listed" for the
    # wrong reason, so one failed batch fails the lookup.
    fail_third, requests[:] = True, []
    async with lookup_client(respond, requests) as c:
        assert await lookup_arxiv_details(ids, client=c) is None
