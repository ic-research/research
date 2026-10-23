"""Recognize a DOI in the forms a researcher pastes, and resolve it to the
places an open copy of the paper might be downloaded from
(specs/009-arxiv-doi-import).

Parsing never touches the network, and a pasted doi.org link is only ever
read for the DOI in it, never fetched (FR-004). Resolution only talks to
fixed metadata services — CrossRef, Unpaywall (when UNPAYWALL_EMAIL is set)
and doi.org's handle API — and returns the PDF locations they list, for
the guarded fetcher to try.
"""

from __future__ import annotations

import html
import logging
import re
from dataclasses import dataclass, field
from typing import Literal
from urllib.parse import quote, unquote, urlsplit

import httpx

from app.config import get_settings
from app.ingestion.arxiv import parse_arxiv_id
from app.ingestion.names import split_name

logger = logging.getLogger("ic_research.doi")

USER_AGENT = "ICResearch/0.1 (local research desk)"
CROSSREF_URL = "https://api.crossref.org/works/{doi}"
UNPAYWALL_URL = "https://api.unpaywall.org/v2/{doi}"
HANDLE_URL = "https://doi.org/api/handles/{doi}"
ARXIV_DOI_PREFIX = "10.48550/arxiv."

# "10." + a registrant code of 4-9 digits (optionally with ".sub" parts) +
# "/" + a non-empty suffix with no whitespace. CrossRef's own guidance
# suggests the same prefix shape; the suffix is left permissive because
# older DOIs use characters like < > # ; ( ).
_DOI = re.compile(r"^10\.\d{4,9}(?:\.\d+)*/\S+$")
_DOI_HOSTS = {"doi.org", "dx.doi.org"}
_DOI_PREFIX = re.compile(r"^doi\s*:\s*", re.IGNORECASE)
_TRAILING_PUNCTUATION = ".,;:"
# Where a DOI starts inside a publisher link's path (".../doi/full/10.1002/...").
_DOI_IN_PATH = re.compile(r"10\.\d{4,9}(?:\.\d+)*/")
# Views publishers append after the DOI in their links; a DOI suffix can
# contain "/" and ".", so only these known endings are removed.
_VIEW_SUFFIX = re.compile(
    r"(?:/(?:full|abstract|abs|html|pdf|epdf|pdfdirect|fulltext|summary|references|figures|"
    r"metrics|citedby|suppl|supplementary-material|reader|epub|meta|info|tab-article-info)"
    r"|\.(?:full|abstract|full\.pdf|pdf|html))$",
    re.IGNORECASE,
)


def _strip_copy_punctuation(text: str) -> str:
    """Drop punctuation that comes along when a DOI is copied out of running
    text ("… doi:10.1038/nature14539."), keeping brackets a DOI really has:
    a closing one is only dropped when it has no opening partner."""
    while text:
        if text[-1] in _TRAILING_PUNCTUATION:
            text = text[:-1]
        elif text[-1] in ")]}" and text.count(text[-1]) > text.count(
            {")": "(", "]": "[", "}": "{"}[text[-1]]
        ):
            text = text[:-1]
        else:
            break
    return text


def split_doi(raw: str) -> str | None:
    """The DOI in `raw`, with its original case, or None. Use parse_doi()
    for the canonical (lower-cased) form."""
    text = (raw or "").strip()
    if not text:
        return None
    text = _DOI_PREFIX.sub("", text)

    lowered = text.lower()
    looks_like_url = "://" in text or lowered.startswith(
        ("doi.org/", "dx.doi.org/", "www.doi.org/")
    )
    if looks_like_url:
        parts = urlsplit(text if "://" in text else f"https://{text}")
        if parts.scheme.lower() not in {"http", "https"}:
            return None
        host = (parts.hostname or "").lower().removeprefix("www.")
        # Only the path is read; tracking parameters or a #fragment copied
        # along with the link are ignored. The link itself is never fetched.
        path = unquote(parts.path.lstrip("/"))
        if host in _DOI_HOSTS:
            text = path
        else:
            # A publisher's page for the paper: many carry the DOI in their
            # path (onlinelibrary.wiley.com/doi/10.1002/..., journals.aps.org/
            # prd/abstract/10.1103/...), some in the query (?doi=10.5771/...).
            start = _DOI_IN_PATH.search(path)
            if start is not None:
                text = path[start.start() :]
                # A second DOI later in the path (a supplement's) ends the first.
                second = _DOI_IN_PATH.search(text, 1)
                if second is not None:
                    text = text[: second.start()].rstrip("/")
            else:
                query = unquote(parts.query)
                start = _DOI_IN_PATH.search(query)
                if start is None:
                    return None
                text = re.split(r"[&\s#]", query[start.start() :], maxsplit=1)[0]
            while True:
                trimmed = _VIEW_SUFFIX.sub("", text)
                if trimmed == text:
                    break
                text = trimmed
            # bioRxiv and medRxiv (10.1101) links add the preprint version
            # ("...123456v2"); the DOI itself has none. Other DOIs may
            # really end in "v2", so this is for 10.1101 only.
            if text.lower().startswith("10.1101/"):
                text = re.sub(r"v\d+$", "", text)

    text = _strip_copy_punctuation(text)
    return text if _DOI.fullmatch(text) else None


def parse_doi(raw: str) -> str | None:
    """Canonical DOI (lower-cased — DOIs are case-insensitive) or None."""
    doi = split_doi(raw)
    return doi.lower() if doi else None


# --- Resolution (T007) -------------------------------------------------------


@dataclass(frozen=True)
class PdfCandidate:
    url: str
    source: Literal["unpaywall", "crossref"]
    # A submitted (pre-review) version rather than the published paper.
    preprint: bool = False


@dataclass
class DoiResolution:
    """What the metadata services know about a DOI that exists. `candidates`
    are in the order to try them: published versions before preprints.
    `preprint_arxiv_id` is an arXiv preprint to fall back on last.
    `authors` and `year` are CrossRef's (specs/011-author-year-citations):
    None when CrossRef had no record, `authors` [] when it lists none."""

    title: str | None = None
    authors: list[dict[str, str]] | None = None
    year: int | None = None
    # CrossRef's journal or proceedings title, and its abstract as plain
    # text (specs/014-paper-library): "" when it has none, None without a record.
    venue: str | None = None
    abstract: str | None = None
    candidates: list[PdfCandidate] = field(default_factory=list)
    preprint_arxiv_id: str | None = None


class DoiNotFound(Exception):
    """doi.org says this DOI doesn't exist."""


class DoiLookupUnreachable(Exception):
    """No metadata service could be reached, so nothing is known."""


_UNAVAILABLE = object()  # a service that couldn't be reached (network / 5xx)


def _clean_title(raw: str | None) -> str | None:
    """CrossRef titles can carry inline markup ("<i>In vivo</i> imaging")."""
    if not raw:
        return None
    text = html.unescape(re.sub(r"<[^>]+>", "", raw))
    text = " ".join(text.split())
    return text or None


def _path(doi: str) -> str:
    return quote(doi, safe="/")


async def _get_json(client: httpx.AsyncClient, url: str, **kwargs):
    """The JSON body; None for a 4xx (the service answered: it doesn't have
    it); _UNAVAILABLE for a network failure, a 5xx or a non-JSON body."""
    try:
        response = await client.get(url, **kwargs)
    except httpx.HTTPError as exc:
        logger.warning("DOI lookup failed for %s: %s", url, exc)
        return _UNAVAILABLE
    if response.status_code >= 500:
        return _UNAVAILABLE
    if response.status_code >= 400:
        return None
    try:
        return response.json()
    except ValueError:
        return _UNAVAILABLE


def _arxiv_preprint(message: dict) -> str | None:
    """CrossRef records an arXiv preprint either by its arXiv id or by
    arXiv's DOI (10.48550/arXiv.X)."""
    for relation in (message.get("relation") or {}).get("has-preprint") or []:
        id_type = (relation.get("id-type") or "").lower()
        value = relation.get("id") or ""
        if id_type == "arxiv":
            arxiv_id = parse_arxiv_id(value)
        elif id_type == "doi" and value.lower().startswith(ARXIV_DOI_PREFIX):
            arxiv_id = parse_arxiv_id(value[len(ARXIV_DOI_PREFIX) :])
        else:
            arxiv_id = None
        if arxiv_id:
            return arxiv_id
    return None


def _crossref_author(raw: dict) -> dict[str, str] | None:
    """One CrossRef author as an Author: {"family", "given"} for a person,
    {"name"} for an organization."""
    family, given, name = (
        " ".join((raw.get(key) or "").split()) for key in ("family", "given", "name")
    )
    if family.strip("-.\u2010 "):
        return {"family": family, "given": given} if given else {"family": family}
    if given:
        # Some records put the whole name under given names with family "-"
        # (seen while checking names against CrossRef, spec 011 T003).
        return split_name(given)
    return {"name": name} if name else None


def _crossref_authors(message: dict) -> list[dict[str, str]]:
    return [
        author
        for raw in message.get("author") or []
        if isinstance(raw, dict) and (author := _crossref_author(raw)) is not None
    ]


def _crossref_year(message: dict) -> int | None:
    """`issued` is CrossRef's earliest publication date, print or online;
    the others are only consulted when it's missing."""
    for key in ("issued", "published", "published-print", "published-online"):
        parts = (message.get(key) or {}).get("date-parts") or []
        if parts and parts[0] and isinstance(parts[0][0], int):
            return parts[0][0]
    return None


def _crossref_venue(message: dict) -> str:
    """The journal or proceedings, longest name first (CrossRef lists the
    full name and abbreviations)."""
    names = [n for n in message.get("container-title") or [] if isinstance(n, str) and n.strip()]
    return " ".join(max(names, key=len).split()) if names else ""


_JATS_TAG = re.compile(r"<[^>]+>")


def _crossref_abstract(message: dict) -> str:
    """CrossRef abstracts are JATS XML: tags removed, a leading "Abstract"
    heading dropped, entities decoded, whitespace collapsed."""
    raw = message.get("abstract")
    if not isinstance(raw, str):
        return ""
    text = " ".join(html.unescape(_JATS_TAG.sub(" ", raw)).split())
    return re.sub(r"^abstract[:.]?\s+", "", text, flags=re.IGNORECASE)


def _crossref_pdf_links(message: dict) -> list[str]:
    urls = []
    for link in message.get("link") or []:
        content_type = (link.get("content-type") or "").split(";")[0].strip().lower()
        url = link.get("URL")
        if content_type == "application/pdf" and url and url not in urls:
            urls.append(url)
    return urls


def _unpaywall_locations(record: dict) -> list[tuple[str, bool]]:
    """(url_for_pdf, is_preprint) with Unpaywall's best location first."""
    locations = []
    best = record.get("best_oa_location")
    for location in ([best] if best else []) + (record.get("oa_locations") or []):
        url = (location or {}).get("url_for_pdf")
        if url and url not in [u for u, _ in locations]:
            locations.append((url, location.get("version") == "submittedVersion"))
    return locations


async def lookup_crossref_details(
    doi: str, *, client: httpx.AsyncClient | None = None
) -> tuple[list[dict[str, str]], int | None, str, str] | None:
    """(authors, year, venue, abstract) from CrossRef alone, for papers
    imported before these were stored (specs/011-author-year-citations,
    FR-007; specs/014-paper-library). ([], None, "", "") when CrossRef has
    no record of the DOI (it answered); None when it couldn't be reached,
    which is worth retrying later."""
    if client is None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(20.0, connect=10.0),
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            trust_env=False,
        ) as own_client:
            return await lookup_crossref_details(doi, client=own_client)
    crossref = await _get_json(client, CROSSREF_URL.format(doi=_path(doi)))
    if crossref is _UNAVAILABLE:
        return None
    message = crossref.get("message") if isinstance(crossref, dict) else None
    if not isinstance(message, dict):
        return [], None, "", ""
    return (
        _crossref_authors(message),
        _crossref_year(message),
        _crossref_venue(message),
        _crossref_abstract(message),
    )


async def resolve_doi(
    doi: str,
    *,
    client: httpx.AsyncClient | None = None,
    email: str | None = None,
) -> DoiResolution:
    """Look `doi` (canonical, from parse_doi) up. Raises DoiNotFound or
    DoiLookupUnreachable; otherwise returns what was found — possibly with
    no candidates at all, which the importer reports as "no copy that can
    be downloaded automatically". `email` defaults to UNPAYWALL_EMAIL."""
    email = email if email is not None else get_settings().unpaywall_email
    if client is None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(20.0, connect=10.0),
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            trust_env=False,
        ) as own_client:
            return await _resolve(doi, own_client, email)
    return await _resolve(doi, client, email)


async def _resolve(doi: str, client: httpx.AsyncClient, email: str | None) -> DoiResolution:
    crossref = await _get_json(client, CROSSREF_URL.format(doi=_path(doi)))
    message = crossref.get("message") if isinstance(crossref, dict) else None

    unpaywall = None
    if email:
        unpaywall = await _get_json(
            client, UNPAYWALL_URL.format(doi=_path(doi)), params={"email": email}
        )
    record = unpaywall if isinstance(unpaywall, dict) else None

    some_service_down = crossref is _UNAVAILABLE or unpaywall is _UNAVAILABLE

    if message is None and record is None:
        if some_service_down:
            raise DoiLookupUnreachable(doi)
        # Neither service has it. Is that because it doesn't exist, or
        # because it's registered elsewhere (DataCite: datasets, Zenodo)?
        handle = await _get_json(client, HANDLE_URL.format(doi=_path(doi)))
        if handle is _UNAVAILABLE:
            raise DoiLookupUnreachable(doi)
        if handle is None or handle.get("responseCode") != 1:
            raise DoiNotFound(doi)
        return DoiResolution()

    resolution = DoiResolution(
        title=_clean_title(((message or {}).get("title") or [None])[0])
        or _clean_title((record or {}).get("title")),
        preprint_arxiv_id=_arxiv_preprint(message) if message else None,
        authors=_crossref_authors(message) if message else None,
        year=_crossref_year(message) if message else None,
        venue=_crossref_venue(message) if message else None,
        abstract=_crossref_abstract(message) if message else None,
    )
    unpaywall_locations = _unpaywall_locations(record) if record else []
    published = [
        PdfCandidate(url, "unpaywall") for url, preprint in unpaywall_locations if not preprint
    ]
    published += [PdfCandidate(url, "crossref") for url in _crossref_pdf_links(message or {})]
    submitted = [
        PdfCandidate(url, "unpaywall", preprint=True)
        for url, preprint in unpaywall_locations
        if preprint
    ]
    seen: set[str] = set()
    for candidate in published + submitted:
        if candidate.url not in seen:
            seen.add(candidate.url)
            resolution.candidates.append(candidate)
    if some_service_down and not resolution.candidates and not resolution.preprint_arxiv_id:
        # The service that was down might have listed a copy: "try again",
        # not "there's no copy".
        raise DoiLookupUnreachable(doi)
    return resolution
