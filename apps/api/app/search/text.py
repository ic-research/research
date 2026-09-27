"""Readable text, word matches, and snippets for search
(specs/010-cross-project-search, FR-002/FR-007).

Everything is matched against *readable* text: drafts' HTML and notes' or
passages' markdown symbols are removed first, so a search for "span" never
matches markup, and "routing collapse" matches "**routing** collapse".
Snippets come back as plain text plus highlight offsets into the snippet,
so the browser never has to render HTML from the server.
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from html.parser import HTMLParser

SNIPPET_WIDTH = 160
ELLIPSIS = "…"

_BLOCK_TAGS = {
    "p", "div", "br", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6",
    "blockquote", "pre", "tr", "td", "th", "table", "hr",
}  # fmt: skip


class _TextOnly(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _BLOCK_TAGS:
            self.parts.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag in _BLOCK_TAGS:
            self.parts.append(" ")

    def handle_data(self, data: str) -> None:
        self.parts.append(data)


_MD_LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")  # [text](url) / ![alt](src) -> text
_MD_STRONG = re.compile(r"(\*\*|__)(.+?)\1")
_MD_EMPHASIS = re.compile(r"(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])")
# _italic_ only when the underscores aren't part of a word (snake_case stays).
_MD_UNDERSCORE_EMPHASIS = re.compile(r"(?<!\w)_(?!\s)([^_\n]+?)(?<!\s)_(?!\w)")
_MD_CODE = re.compile(r"`+")
_MD_LINE_PREFIX = re.compile(r"(?m)^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?=\S))")
# Markdown tables: separator rows (|---|:--:|) go; cell borders become spacing.
_MD_TABLE_SEPARATOR = re.compile(r"\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*")
_MD_TABLE_BORDERS = re.compile(r"\s*\|+\s*")
# Inline HTML that PDF-to-markdown conversion leaves in (<u>, <br>, <sup>):
# "<" must be followed directly by a letter, so "a < b" in a note stays.
_INLINE_TAG = re.compile(r"</?[A-Za-z][A-Za-z0-9]*(?:\s[^<>]*)?/?>")
_WHITESPACE = re.compile(r"\s+")


def plain_text(raw: str | None, *, html_input: bool = False) -> str:
    """`raw` as readable text on one line: tags (when `html_input`) and
    markdown symbols removed, entities decoded, whitespace collapsed."""
    text = raw or ""
    if html_input:
        parser = _TextOnly()
        parser.feed(text)
        parser.close()
        text = "".join(parser.parts)
    else:
        text = html.unescape(_INLINE_TAG.sub(" ", text))
    text = _MD_LINK.sub(r"\1", text)
    text = _MD_TABLE_SEPARATOR.sub(" ", text)
    text = _MD_TABLE_BORDERS.sub(" ", text)
    text = _MD_LINE_PREFIX.sub("", text)
    text = _MD_STRONG.sub(r"\2", text)
    text = _MD_EMPHASIS.sub(r"\1", text)
    text = _MD_UNDERSCORE_EMPHASIS.sub(r"\1", text)
    text = _MD_CODE.sub("", text)
    # U+FFFD: a symbol the PDF extraction couldn't decode; it only adds noise.
    text = text.replace("\ufffd", " ")
    return _WHITESPACE.sub(" ", text).strip()


def _pattern(query: str) -> re.Pattern[str] | None:
    words = query.split()
    if not words:
        return None
    # Any run of whitespace in the query matches any run in the text.
    return re.compile(r"\s+".join(re.escape(word) for word in words), re.IGNORECASE)


def find_matches(text: str, query: str) -> list[tuple[int, int]]:
    """Case-insensitive, non-overlapping (start, end) offsets of `query` in
    `text`. A regex with IGNORECASE rather than lower-casing both sides:
    lower-casing can change a string's length ("İ" -> "i̇"), which would
    shift every offset after it."""
    pattern = _pattern(query)
    if pattern is None:
        return []
    return [(m.start(), m.end()) for m in pattern.finditer(text)]


@dataclass(frozen=True)
class TextMatch:
    snippet: str
    # (start, end) offsets into `snippet`, for every match that fits in it.
    highlights: list[tuple[int, int]]
    match_count: int


def _window(text: str, start: int, end: int, width: int) -> tuple[int, int]:
    """A window of about `width` characters containing [start, end), roughly
    centered on it and widened to word boundaries."""
    if len(text) <= width:
        return 0, len(text)
    spare = max(0, width - (end - start))
    left = max(0, start - spare // 2)
    right = min(len(text), left + max(width, end - start))
    left = max(0, right - max(width, end - start))
    # Don't cut words: move outwards to the nearest space (bounded).
    if left > 0:
        space = text.rfind(" ", max(0, left - 20), left)
        left = space + 1 if space != -1 else left
    if right < len(text):
        space = text.find(" ", right, min(len(text), right + 20))
        right = space if space != -1 else right
    return left, right


def match_text(
    raw: str | None, query: str, *, html_input: bool = False, width: int = SNIPPET_WIDTH
) -> TextMatch | None:
    """The first match of `query` in `raw`'s readable text, as a snippet
    with highlight offsets, or None when there's no match."""
    text = plain_text(raw, html_input=html_input)
    matches = find_matches(text, query)
    if not matches:
        return None
    first_start, first_end = matches[0]
    left, right = _window(text, first_start, first_end, width)
    prefix = ELLIPSIS if left > 0 else ""
    suffix = ELLIPSIS if right < len(text) else ""
    snippet = f"{prefix}{text[left:right]}{suffix}"
    shift = len(prefix) - left
    highlights = [(s + shift, e + shift) for s, e in matches if s >= left and e <= right]
    return TextMatch(snippet=snippet, highlights=highlights, match_count=len(matches))
