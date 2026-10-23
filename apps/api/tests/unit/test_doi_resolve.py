"""Tests for app.ingestion.doi.resolve_doi (specs/009-arxiv-doi-import,
T007/T008). CrossRef payloads mirror the live API's shape (checked
2026-09-26); Unpaywall's follow its documented record format. Every case
records which services were contacted, so "Unpaywall is never called
without an email" is asserted, not assumed."""

import json
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from app.ingestion import doi as doi_module
from app.ingestion.doi import (
    DoiLookupUnreachable,
    DoiNotFound,
    PdfCandidate,
    lookup_crossref_details,
    resolve_doi,
)

DOI = "10.1038/s41586-021-03819-2"
PUBLISHER_PDF = "https://www.nature.com/articles/s41586-021-03819-2.pdf"
PMC_PDF = "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8371605/pdf/41586_2021_Article_3819.pdf"
PREPRINT_PDF = "https://www.biorxiv.org/content/10.1101/2021.01.01.000000v1.full.pdf"


def crossref_message(**overrides):
    message = {
        "DOI": DOI,
        "title": ["Highly accurate protein structure prediction with <i>AlphaFold</i> &amp; more"],
        "link": [
            {
                "URL": PUBLISHER_PDF,
                "content-type": "application/pdf",
                "intended-application": "text-mining",
            },
            {
                "URL": PUBLISHER_PDF.removesuffix(".pdf"),
                "content-type": "text/html",
                "intended-application": "text-mining",
            },
            {
                "URL": PUBLISHER_PDF,
                "content-type": "application/pdf",
                "intended-application": "similarity-checking",
            },
        ],
        "relation": {
            "has-review": [{"id-type": "doi", "id": "10.3410/f.1", "asserted-by": "object"}]
        },
    }
    message.update(overrides)
    return {"status": "ok", "message-type": "work", "message": message}


def unpaywall_record(*locations, title="AlphaFold (Unpaywall title)"):
    return {
        "doi": DOI,
        "title": title,
        "is_oa": bool(locations),
        "best_oa_location": locations[0] if locations else None,
        "oa_locations": list(locations),
    }


def location(url, version="publishedVersion"):
    return {"url": url, "url_for_pdf": url, "version": version, "host_type": "repository"}


class Services:
    """A MockTransport answering for CrossRef, Unpaywall and doi.org, with
    each one configurable as a payload, a status code, or a network error."""

    def __init__(self, crossref=None, unpaywall=None, handle=None):
        self.answers = {"crossref": crossref, "unpaywall": unpaywall, "handle": handle}
        self.requests: list[httpx.Request] = []

    def contacted(self) -> list[str]:
        names = {
            "api.crossref.org": "crossref",
            "api.unpaywall.org": "unpaywall",
            "doi.org": "handle",
        }
        return [names[r.url.host] for r in self.requests]

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        name = {
            "api.crossref.org": "crossref",
            "api.unpaywall.org": "unpaywall",
            "doi.org": "handle",
        }[request.url.host]
        answer = self.answers[name]
        if answer is None:
            raise AssertionError(f"{name} should not have been contacted")
        if answer == "network":
            raise httpx.ConnectError("down", request=request)
        if isinstance(answer, int):
            return httpx.Response(answer, content=b"Resource not found.")
        if isinstance(answer, bytes):
            return httpx.Response(200, content=answer)
        return httpx.Response(200, json=answer)

    async def resolve(self, doi=DOI, email=None):
        async with httpx.AsyncClient(transport=httpx.MockTransport(self.handler)) as client:
            return await resolve_doi(doi, client=client, email=email)


async def test_crossref_gives_the_cleaned_title_and_its_pdf_links_only():
    services = Services(crossref=crossref_message())
    result = await services.resolve()
    assert result.title == "Highly accurate protein structure prediction with AlphaFold & more"
    assert result.candidates == [PdfCandidate(PUBLISHER_PDF, "crossref")]
    assert result.preprint_arxiv_id is None


async def test_without_an_email_unpaywall_is_never_contacted():
    services = Services(crossref=crossref_message())
    await services.resolve(email=None)
    assert services.contacted() == ["crossref"]


async def test_the_configured_email_is_used_by_default(monkeypatch):
    monkeypatch.setattr(
        doi_module, "get_settings", lambda: SimpleNamespace(unpaywall_email="owner@lab.example")
    )
    services = Services(crossref=crossref_message(), unpaywall=unpaywall_record())
    await services.resolve()
    unpaywall_request = next(r for r in services.requests if r.url.host == "api.unpaywall.org")
    assert unpaywall_request.url.params["email"] == "owner@lab.example"
    crossref_request = next(r for r in services.requests if r.url.host == "api.crossref.org")
    assert "owner@lab.example" not in str(crossref_request.url)  # only Unpaywall gets it
    assert "owner@lab.example" not in str(crossref_request.headers)


async def test_published_versions_come_before_preprints_and_duplicates_are_dropped():
    services = Services(
        crossref=crossref_message(),
        unpaywall=unpaywall_record(
            location(
                PREPRINT_PDF, version="submittedVersion"
            ),  # Unpaywall's "best", but a preprint
            location(PMC_PDF, version="acceptedVersion"),
            location(PUBLISHER_PDF),  # same URL CrossRef lists
        ),
    )
    result = await services.resolve(email="owner@lab.example")
    assert result.candidates == [
        PdfCandidate(PMC_PDF, "unpaywall"),
        PdfCandidate(PUBLISHER_PDF, "unpaywall"),
        PdfCandidate(PREPRINT_PDF, "unpaywall", preprint=True),
    ]


@pytest.mark.parametrize(
    "relation, expected",
    [
        ({"id-type": "arxiv", "id": "2302.04668v2", "asserted-by": "subject"}, "2302.04668v2"),
        (
            {"id-type": "doi", "id": "10.48550/arXiv.2302.04668", "asserted-by": "subject"},
            "2302.04668",
        ),
        (
            {"id-type": "doi", "id": "10.1101/821363", "asserted-by": "subject"},
            None,
        ),  # bioRxiv: out of scope
    ],
)
async def test_an_arxiv_preprint_is_found_in_either_form(relation, expected):
    services = Services(crossref=crossref_message(link=[], relation={"has-preprint": [relation]}))
    result = await services.resolve()
    assert result.preprint_arxiv_id == expected


async def test_a_doi_that_does_not_exist_is_not_found():
    services = Services(crossref=404, handle=404)
    with pytest.raises(DoiNotFound):
        await services.resolve(doi="10.9999/definitely-not-real")
    assert services.contacted() == ["crossref", "handle"]


async def test_a_doi_registered_elsewhere_exists_with_nothing_to_download():
    # e.g. a Zenodo dataset: DataCite, not CrossRef.
    handle = {"responseCode": 1, "handle": "10.5281/zenodo.3242074", "values": []}
    services = Services(crossref=404, handle=handle)
    result = await services.resolve(doi="10.5281/zenodo.3242074")
    assert result.candidates == []
    assert result.preprint_arxiv_id is None


async def test_nothing_reachable_is_unreachable_not_not_found():
    services = Services(crossref="network")
    with pytest.raises(DoiLookupUnreachable):
        await services.resolve()
    assert services.contacted() == ["crossref"]  # no guessing via the handle API


async def test_a_crossref_server_error_or_garbage_counts_as_unreachable():
    for answer in (503, b"<html>maintenance</html>"):
        with pytest.raises(DoiLookupUnreachable):
            await Services(crossref=answer).resolve()


async def test_the_handle_api_being_down_is_unreachable():
    with pytest.raises(DoiLookupUnreachable):
        await Services(crossref=404, handle="network").resolve()


async def test_unpaywall_alone_is_enough_when_crossref_is_down():
    services = Services(crossref=503, unpaywall=unpaywall_record(location(PMC_PDF)))
    result = await services.resolve(email="owner@lab.example")
    assert result.title == "AlphaFold (Unpaywall title)"
    assert result.candidates == [PdfCandidate(PMC_PDF, "unpaywall")]


async def test_nothing_found_while_unpaywall_was_down_is_unreachable_not_no_copy():
    # Unpaywall might have listed a copy; "try again" is the honest answer.
    services = Services(crossref=crossref_message(link=[]), unpaywall="network")
    with pytest.raises(DoiLookupUnreachable):
        await services.resolve(email="owner@lab.example")


async def test_nothing_listed_anywhere_is_an_empty_resolution():
    services = Services(crossref=crossref_message(link=[]), unpaywall=404)
    result = await services.resolve(email="owner@lab.example")
    assert result.title is not None
    assert result.candidates == []


async def test_special_characters_in_the_doi_are_encoded_in_the_lookup_path():
    services = Services(crossref=crossref_message())
    await services.resolve(doi="10.46298/lmcs-20(1:8)2024")
    assert services.requests[0].url.raw_path == b"/works/10.46298/lmcs-20%281%3A8%292024"


# Authors and year (specs/011-author-year-citations, T005), from CrossRef
# records recorded on 2026-10-06 (tests/fixtures/crossref; affiliations,
# ORCIDs and reference lists removed).

CROSSREF_FIXTURES = Path(__file__).parents[1] / "fixtures" / "crossref"


def recorded(name: str) -> dict:
    return json.loads((CROSSREF_FIXTURES / name).read_text())


async def test_crossref_gives_the_authors_in_order_and_the_year():
    result = await Services(crossref=recorded("alphafold.json")).resolve()
    assert len(result.authors) == 34
    assert result.authors[:2] == [
        {"family": "Jumper", "given": "John"},
        {"family": "Evans", "given": "Richard"},
    ]
    assert result.authors[-1] == {"family": "Hassabis", "given": "Demis"}


async def test_the_year_is_the_earliest_publication_online_or_in_print():
    record = recorded("alphafold.json")
    message = record["message"]
    # Online 15 July 2021, in print 26 August 2021: CrossRef's `issued`.
    assert message["published-online"]["date-parts"][0][:2] == [2021, 7]
    assert message["published-print"]["date-parts"][0][:2] == [2021, 8]
    assert (await Services(crossref=record).resolve()).year == 2021


async def test_organizations_are_kept_whole_among_hundreds_of_authors():
    result = await Services(crossref=recorded("belle2.json")).resolve(
        doi="10.1103/physrevd.110.112003"
    )
    assert len(result.authors) == 375
    assert result.authors[0] == {"family": "Adachi", "given": "I."}
    assert {"name": "Belle II Collaboration"} in result.authors
    assert result.year == 2024


async def test_particles_stay_in_crossrefs_family_name():
    result = await Services(crossref=recorded("lmcs_van_gool.json")).resolve(
        doi="10.46298/lmcs-20(1:8)2024"
    )
    assert result.authors[0] == {"family": "van Gool", "given": "Sam"}
    assert result.year == 2024


async def test_a_whole_name_filed_under_given_names_is_split():
    # Recorded: four authors with family "-" and the full name as given.
    record = recorded("family_dash.json")
    assert record["message"]["author"][0] == {
        "given": "Daniel Fesalbon",
        "family": "-",
        "sequence": "first",
        "role": [{"role": "author", "vocabulary": "crossref"}],
    }
    result = await Services(crossref=record).resolve(doi="10.36948/ijfmr.2024.v06i02.14927")
    assert result.authors[0] == {"family": "Fesalbon", "given": "Daniel"}
    assert all("-" not in author.get("family", "") for author in result.authors)


@pytest.mark.parametrize(
    "raw, expected",
    [
        ({"family": "Plato"}, {"family": "Plato"}),  # no given names
        ({"family": "  van  Gool ", "given": " Sam "}, {"family": "van Gool", "given": "Sam"}),
        ({"name": "World Health Organization"}, {"name": "World Health Organization"}),
        ({"family": "", "given": "Daniel Fesalbon"}, {"family": "Fesalbon", "given": "Daniel"}),
        ({"family": "‐", "given": "Ada Lovelace"}, {"family": "Lovelace", "given": "Ada"}),
        ({"family": "-", "given": "ATLAS Collaboration"}, {"name": "ATLAS Collaboration"}),
    ],
)
async def test_each_kind_of_crossref_author(raw, expected):
    result = await Services(crossref=crossref_message(author=[raw])).resolve()
    assert result.authors == [expected]


async def test_entries_with_no_name_at_all_are_skipped():
    message = crossref_message(
        author=[{"family": "-"}, {"sequence": "additional"}, "junk", {"family": "Ng"}]
    )
    result = await Services(crossref=message).resolve()
    assert result.authors == [{"family": "Ng"}]


@pytest.mark.parametrize(
    "dates, expected",
    [
        (
            {"issued": {"date-parts": [[2019, 5]]}, "published-print": {"date-parts": [[2020]]}},
            2019,
        ),
        (
            {
                "issued": {"date-parts": [[None]]},
                "published-online": {"date-parts": [[2018, 1, 2]]},
            },
            2018,
        ),
        ({"published-print": {"date-parts": [[2017]]}}, 2017),
        ({}, None),
        ({"issued": {"date-parts": [[]]}}, None),
    ],
)
async def test_the_year_falls_back_when_issued_is_missing(dates, expected):
    result = await Services(crossref=crossref_message(**dates)).resolve()
    assert result.year == expected


async def test_a_record_with_no_authors_is_answered_but_empty():
    result = await Services(crossref=crossref_message()).resolve()
    # [] (CrossRef answered, lists none), not None (unknown).
    assert result.authors == []


async def test_without_a_crossref_record_authors_are_unknown():
    # Unpaywall alone found it; its record isn't used for details.
    services = Services(crossref=503, unpaywall=unpaywall_record(location(PMC_PDF)))
    result = await services.resolve(email="owner@lab.example")
    assert result.authors is None and result.year is None


# lookup_crossref_details: CrossRef alone, for older imports (spec 011, T007).


async def lookup_with(services, doi=DOI):
    async with httpx.AsyncClient(transport=httpx.MockTransport(services.handler)) as client:
        return await lookup_crossref_details(doi, client=client)


async def test_the_details_lookup_asks_only_crossref():
    services = Services(crossref=recorded("alphafold.json"))
    authors, year, _venue, _abstract = await lookup_with(services)
    assert services.contacted() == ["crossref"]
    assert (len(authors), authors[0], year) == (34, {"family": "Jumper", "given": "John"}, 2021)


async def test_no_crossref_record_is_answered_with_no_details():
    # A DataCite DOI (Zenodo, datasets): looked up, none listed.
    assert await lookup_with(Services(crossref=404)) == ([], None, "", "")


@pytest.mark.parametrize("answer", [503, "network", b"<html>not json"])
async def test_an_unreachable_crossref_is_no_answer(answer):
    assert await lookup_with(Services(crossref=answer)) is None
