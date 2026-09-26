"""Deterministic citation attachment: given a project's source excerpts and
freshly generated/revised article HTML, find which excerpts the article's
wording actually echoes and attach numbered citations after the fact —
never by asking the writer to self-report them (constitution Principle VI;
see specs/007-citations-references/plan.md's "Grounding mechanism").
"""

from __future__ import annotations

import re
import uuid
from html.parser import HTMLParser
from typing import TypedDict

from app.articles.markdown import _BLOCK_TAGS, _normalize_ws, find_plain_text_span

# Below this length, a quoted excerpt is too generic (a stray short phrase)
# to cite reliably — an exact match wouldn't mean much.
MIN_EXCERPT_LENGTH = 20


class SourceExcerptLike(TypedDict):
    id: str
    document_id: str
    page: int
    quoted_text: str


def attach_citations(content: str, excerpts: list[SourceExcerptLike]) -> tuple[str, list[dict]]:
    """Scan `content` (article HTML) for substrings matching any excerpt's
    quoted_text, insert a numbered `<span data-citation>` marker right after
    each match found, and return the updated content plus the reference
    list. Citation numbers are assigned in first-appearance order. An
    excerpt with no match in the current content is simply not cited —
    the writer is never asked about citations, so there is nothing to
    fabricate (FR-004).

    Deliberately a <span>, not the more obvious <sup>: the editor already
    registers a Superscript mark whose parse rule unconditionally claims
    every <sup> tag with no way to prioritize past it, which would silently
    strip data-doc/data-page on the very first load. <span> is unclaimed by
    any other registered extension as long as it carries no style attribute
    (see apps/web/components/article/citationNode.ts).
    """
    matches: list[dict] = []
    for excerpt in excerpts:
        text = excerpt["quoted_text"]
        if len(text) < MIN_EXCERPT_LENGTH:
            continue
        span = find_plain_text_span(content, text)
        if span is None:
            continue
        matches.append({"start": span[0], "end": span[1], "excerpt": excerpt})

    if not matches:
        return content, []

    matches.sort(key=lambda m: m["start"])
    for number, match in enumerate(matches, start=1):
        match["number"] = number

    references = [
        {
            "number": match["number"],
            "document_id": str(match["excerpt"]["document_id"]),
            "page": match["excerpt"]["page"],
            "snippet": match["excerpt"]["quoted_text"],
            "source_excerpt_id": str(match["excerpt"]["id"]),
        }
        for match in matches
    ]

    # Insert from the last position backwards so earlier offsets, computed
    # against the original content, stay valid as the string grows.
    new_content = content
    for match in sorted(matches, key=lambda m: -m["end"]):
        marker = (
            f'<span class="citation" data-citation="{match["number"]}" '
            f'data-doc="{match["excerpt"]["document_id"]}" data-page="{match["excerpt"]["page"]}">'
            f'[{match["number"]}]</span>'
        )
        end = match["end"]
        new_content = new_content[:end] + marker + new_content[end:]

    return new_content, references


# A citation number the model may copy into a quoted claim, e.g. "... levels.[1]".
_QUOTED_MARKER = re.compile(r"\s*\[\d+\]")
# A sentence ends at . ! or ? followed by whitespace/end, or at a line break.
_SENTENCE_END = re.compile(r"[.!?](?=\s|$)|\n")


class _CitationAwareText(HTMLParser):
    """Plain text of article HTML with citation markers taken out, recording
    the offset each one sat at so a claim can be checked for one."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.length = 0
        self.marker_positions: list[int] = []
        self._citation_depth = 0

    def _append(self, text: str) -> None:
        self.parts.append(text)
        self.length += len(text)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self._citation_depth:
            if tag == "span":
                self._citation_depth += 1
            return
        if tag == "span" and "citation" in (dict(attrs).get("class") or "").split():
            self._citation_depth = 1
            self.marker_positions.append(self.length)
        elif tag == "br":
            self._append("\n")

    def handle_endtag(self, tag: str) -> None:
        if self._citation_depth:
            if tag == "span":
                self._citation_depth -= 1
            return
        if tag in _BLOCK_TAGS:
            self._append("\n")

    def handle_data(self, data: str) -> None:
        if not self._citation_depth:
            self._append(data)


def uncited_claims(content: str, claims: list[str]) -> list[str]:
    """Of the factual claims the evaluator quoted from the draft, return the
    ones whose sentence carries no citation marker (FR-008).

    The model only judges what counts as a factual claim; whether a claim is
    cited is decided here, from the draft's actual citation markers, so the
    finding can't be wrong about a citation that is or isn't there
    (constitution Principle VI). A claim that can't be found in the draft
    (the model paraphrased instead of quoting) is left out rather than
    reported unchecked.
    """
    parser = _CitationAwareText()
    parser.feed(content or "")
    parser.close()
    text = "".join(parser.parts)
    norm_text, index_map = _normalize_ws(text)

    result: list[str] = []
    for claim in claims:
        needle, _ = _normalize_ws(_QUOTED_MARKER.sub("", claim))
        if not needle:
            continue
        pos = norm_text.find(needle)
        if pos < 0:
            continue
        start = index_map[pos]
        end = index_map[pos + len(needle) - 1] + 1
        # The claim may be a fragment of its sentence; a citation anywhere in
        # that sentence (or right after it) counts.
        boundary = _SENTENCE_END.search(text, max(start, end - 1))
        sentence_end = boundary.end() if boundary else len(text)
        cited = any(
            start <= p and (p <= sentence_end or not text[sentence_end:p].strip())
            for p in parser.marker_positions
        )
        if not cited:
            result.append(claim)
    return result


class _CitationMarkers(HTMLParser):
    """Collects (number, document_id, page) from each citation marker, in
    document order, skipping any marker whose attributes don't parse."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.markers: list[tuple[int, str, int]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "span":
            return
        values = dict(attrs)
        if "citation" not in (values.get("class") or "").split():
            return
        try:
            number = int(values.get("data-citation") or "")
            document_id = str(uuid.UUID(values.get("data-doc") or ""))
            page = int(values.get("data-page") or "")
        except ValueError:
            return
        self.markers.append((number, document_id, page))


def sync_references(content: str, references: list[dict]) -> list[dict]:
    """Rebuild Article.references from the citation markers actually in
    `content`, so the list follows what the researcher does in the editor:
    a manually inserted marker (FR-009) becomes a manual reference, and a
    deleted marker takes its reference with it. A reference whose marker is
    unchanged — same number, document and page — is kept as-is, including
    its excerpt link and snippet."""
    parser = _CitationMarkers()
    parser.feed(content)
    parser.close()

    existing = {(r["number"], str(r["document_id"]), r["page"]): r for r in references}
    synced: list[dict] = []
    seen: set[int] = set()
    for number, document_id, page in parser.markers:
        if number in seen:
            continue
        seen.add(number)
        synced.append(
            existing.get(
                (number, document_id, page),
                {
                    "number": number,
                    "document_id": document_id,
                    "page": page,
                    "snippet": "",
                    "source_excerpt_id": None,
                },
            )
        )
    return synced
