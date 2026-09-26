"""Deterministic citation attachment: given a project's source excerpts and
freshly generated/revised article HTML, find which excerpts the article's
wording actually echoes and attach numbered citations after the fact —
never by asking the writer to self-report them (constitution Principle VI;
see specs/007-citations-references/plan.md's "Grounding mechanism").
"""

from __future__ import annotations

from typing import TypedDict

from app.articles.markdown import find_plain_text_span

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
