"""Resolve an arXiv abs/pdf link or paper id into PDF bytes.

Only arXiv identifiers are accepted. The PDF is always fetched from
https://arxiv.org/pdf/{id} so a pasted URL is never requested directly.
"""

from __future__ import annotations

import logging
import re
import xml.etree.ElementTree as ET
from urllib.parse import urlparse

import httpx

from app.config import get_settings

logger = logging.getLogger("efficio_research.arxiv")

USER_AGENT = "EfficioResearch/0.1 (local research desk)"
PDF_URL = "https://arxiv.org/pdf/{arxiv_id}"
ATOM_URL = "https://export.arxiv.org/api/query"

_NEW_ID = re.compile(r"^\d{4}\.\d{4,5}(?:v\d+)?$")
_OLD_ID = re.compile(r"^[a-z\-]+(?:\.[A-Za-z]{2})?/\d{7}(?:v\d+)?$", re.IGNORECASE)
_ARXIV_HOSTS = {
    "arxiv.org",
    "www.arxiv.org",
    "export.arxiv.org",
    "ar5iv.org",
    "ar5iv.labs.arxiv.org",
}


class ArxivError(Exception):
    def __init__(self, error: str, message: str) -> None:
        super().__init__(message)
        self.error = error
        self.message = message


def parse_arxiv_id(raw: str) -> str | None:
    """Return a canonical arXiv id, or None if the input is not an arXiv paper."""
    text = (raw or "").strip()
    if not text:
        return None
    if text.lower().startswith("arxiv:"):
        text = text.split(":", 1)[1].strip()

    looks_like_url = "://" in text or text.lower().startswith(
        ("arxiv.org/", "www.arxiv.org/", "export.arxiv.org/")
    )
    if looks_like_url:
        parsed = urlparse(text if "://" in text else f"https://{text}")
        host = (parsed.netloc or "").lower()
        if host.startswith("www."):
            host = host[4:]
        if host not in _ARXIV_HOSTS:
            return None
        path = parsed.path.lstrip("/")
        for prefix in ("abs/", "pdf/", "html/", "e-print/", "src/", "format/"):
            if path.lower().startswith(prefix):
                path = path[len(prefix) :]
                break
        path = path.removesuffix(".pdf")
        text = path.strip().strip("/")

    if _NEW_ID.fullmatch(text) or _OLD_ID.fullmatch(text):
        return text
    return None


async def fetch_arxiv_pdf(arxiv_id: str) -> tuple[bytes, str]:
    """Download the PDF for a validated arXiv id. Returns (bytes, title)."""
    settings = get_settings()
    timeout = httpx.Timeout(30.0, connect=10.0)
    headers = {"User-Agent": USER_AGENT, "Accept": "application/pdf"}
    async with httpx.AsyncClient(follow_redirects=True, timeout=timeout, headers=headers) as client:
        title = await _fetch_title(client, arxiv_id)
        try:
            async with client.stream("GET", PDF_URL.format(arxiv_id=arxiv_id)) as response:
                if response.status_code >= 400:
                    raise ArxivError(
                        "download_failed",
                        "Could not download that paper from arXiv.",
                    )
                chunks: list[bytes] = []
                size = 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > settings.max_document_size_bytes:
                        raise ArxivError(
                            "file_too_large",
                            "Document exceeds the 20MB limit.",
                        )
                    chunks.append(chunk)
        except httpx.HTTPError as exc:
            logger.warning("arXiv download failed for %s: %s", arxiv_id, exc)
            raise ArxivError(
                "download_failed",
                "Could not download that paper from arXiv.",
            ) from exc

    data = b"".join(chunks)
    if not data.startswith(b"%PDF"):
        raise ArxivError("download_failed", "That arXiv link did not return a PDF.")
    return data, title or arxiv_id.replace("/", "_")


async def _fetch_title(client: httpx.AsyncClient, arxiv_id: str) -> str | None:
    try:
        response = await client.get(
            ATOM_URL,
            params={"id_list": arxiv_id},
            headers={"User-Agent": USER_AGENT, "Accept": "application/atom+xml"},
        )
        response.raise_for_status()
    except httpx.HTTPError:
        return None
    try:
        root = ET.fromstring(response.content)
    except ET.ParseError:
        return None
    ns = {"atom": "http://www.w3.org/2005/Atom"}
    entry = root.find("atom:entry", ns)
    if entry is None:
        return None
    raw = entry.findtext("atom:title", default="", namespaces=ns) or ""
    title = " ".join(raw.split()).strip()
    return title or None
