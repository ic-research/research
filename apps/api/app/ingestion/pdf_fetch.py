"""Download a PDF from a URL the app didn't choose itself — a location a DOI
metadata service (CrossRef, Unpaywall) returned, or an arXiv PDF link
(specs/009-arxiv-doi-import, FR-004/FR-005).

The URL is treated as untrusted input:

- https only, no embedded credentials;
- redirects are followed by hand (at most MAX_REDIRECTS), and every hop's
  host is resolved and refused if any address it resolves to is not a
  public one (loopback, private, link-local, reserved, multicast, ...);
- no cookies carried between hops, and no proxy / .netrc from the
  environment (a proxy would make the address check meaningless, and
  .netrc holds credentials — FR-006);
- the body is streamed with the document size cap, and must start with
  the PDF signature — a login or cookie-wall page is never returned;
- the whole download, redirects included, gets DOWNLOAD_SECONDS: httpx's
  own timeouts are per read, so a server trickling bytes would otherwise
  hold an import open indefinitely.

Every failure says whether the source *answered* (it's there, just not an
open PDF) or not (network trouble worth retrying), which is what decides
between "no open-access copy" and "couldn't reach the source".
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import socket
from collections.abc import Awaitable, Callable
from typing import Literal
from urllib.parse import urljoin, urlsplit

import httpx

from app.config import get_settings

logger = logging.getLogger("ic_research.pdf_fetch")

USER_AGENT = "ICResearch/0.1 (local research desk)"
MAX_REDIRECTS = 5
# Long enough for a 20MB PDF on a slow connection (about 3 Mbit/s).
DOWNLOAD_SECONDS = 60.0
PDF_SIGNATURE = b"%PDF"
_REDIRECT_STATUSES = {301, 302, 303, 307, 308}

FetchErrorKind = Literal["refused", "not_pdf", "too_large", "unreachable"]
Resolver = Callable[[str, int], Awaitable[list[str]]]


class PdfFetchError(Exception):
    def __init__(self, kind: FetchErrorKind, detail: str, status: int | None = None) -> None:
        super().__init__(detail)
        self.kind = kind
        self.detail = detail
        # The HTTP status that caused this, when one did (4xx/5xx).
        self.status = status

    @property
    def answered(self) -> bool:
        """True when the source responded (so retrying won't help); False for
        network failures and server errors."""
        return self.kind != "unreachable"


async def _system_resolve(host: str, port: int) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [info[4][0] for info in infos]


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global and not (
        ip.is_multicast or ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
    )


async def _check_url(url: str, resolve: Resolver) -> None:
    parts = urlsplit(url)
    if parts.scheme != "https":
        raise PdfFetchError("refused", f"not https: {parts.scheme or 'no scheme'}")
    if parts.username or parts.password:
        raise PdfFetchError("refused", "URL carries credentials")
    host = parts.hostname
    if not host:
        raise PdfFetchError("refused", "URL has no host")
    try:
        addresses = await resolve(host, parts.port or 443)
    except (OSError, socket.gaierror) as exc:
        raise PdfFetchError("unreachable", f"could not resolve {host}: {exc}") from exc
    if not addresses:
        raise PdfFetchError("unreachable", f"{host} resolved to no address")
    if not all(_is_public(address) for address in addresses):
        raise PdfFetchError("refused", f"{host} resolves to a non-public address")


async def fetch_pdf(
    url: str,
    *,
    client: httpx.AsyncClient | None = None,
    resolve: Resolver | None = None,
) -> bytes:
    """Return the PDF at `url`, or raise PdfFetchError. `client` and `resolve`
    are injectable for tests; by default a fresh client and the system
    resolver are used."""
    resolve = resolve or _system_resolve
    if client is None:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, connect=10.0),
            headers={"User-Agent": USER_AGENT, "Accept": "application/pdf"},
            trust_env=False,
        ) as own_client:
            return await _fetch_in_time(url, own_client, resolve)
    return await _fetch_in_time(url, client, resolve)


async def _fetch_in_time(url: str, client: httpx.AsyncClient, resolve: Resolver) -> bytes:
    try:
        async with asyncio.timeout(DOWNLOAD_SECONDS):
            return await _fetch(url, client, resolve)
    except TimeoutError as exc:
        logger.warning("PDF fetch from %s took over %ss", url, DOWNLOAD_SECONDS)
        raise PdfFetchError("unreachable", f"took over {DOWNLOAD_SECONDS:g}s") from exc


async def _fetch(url: str, client: httpx.AsyncClient, resolve: Resolver) -> bytes:
    max_bytes = get_settings().max_document_size_bytes
    current = url
    for _hop in range(MAX_REDIRECTS + 1):
        await _check_url(current, resolve)
        client.cookies.clear()
        try:
            async with client.stream("GET", current, follow_redirects=False) as response:
                if response.status_code in _REDIRECT_STATUSES:
                    location = response.headers.get("location")
                    if not location:
                        raise PdfFetchError(
                            "not_pdf", f"redirect without a location ({response.status_code})"
                        )
                    current = urljoin(current, location)
                    continue
                if response.status_code >= 500:
                    raise PdfFetchError(
                        "unreachable", f"server error {response.status_code}", response.status_code
                    )
                if response.status_code >= 400:
                    raise PdfFetchError(
                        "not_pdf", f"status {response.status_code}", response.status_code
                    )
                return await _read_pdf(response, max_bytes)
        except httpx.HTTPError as exc:
            logger.warning("PDF fetch failed for %s: %s", current, exc)
            raise PdfFetchError("unreachable", str(exc) or type(exc).__name__) from exc
    raise PdfFetchError("refused", f"more than {MAX_REDIRECTS} redirects")


async def _read_pdf(response: httpx.Response, max_bytes: int) -> bytes:
    declared = response.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > max_bytes:
        raise PdfFetchError("too_large", f"declared size {declared} bytes")
    chunks: list[bytes] = []
    size = 0
    checked_signature = False
    async for chunk in response.aiter_bytes():
        size += len(chunk)
        if size > max_bytes:
            raise PdfFetchError("too_large", f"over {max_bytes} bytes")
        chunks.append(chunk)
        # Bail out early on a web page instead of downloading all of it.
        if not checked_signature and size >= len(PDF_SIGNATURE):
            if not b"".join(chunks).startswith(PDF_SIGNATURE):
                raise PdfFetchError("not_pdf", "response is not a PDF")
            checked_signature = True
    data = b"".join(chunks)
    if not data.startswith(PDF_SIGNATURE):
        raise PdfFetchError("not_pdf", "response is not a PDF")
    return data
