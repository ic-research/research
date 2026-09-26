"""Helpers to flatten the article-writer's sections into editor text and
parse them back for the evaluator — Write stores freeform `content` (markdown
or HTML), the writer/evaluator graphs still speak in titled sections.
"""

from __future__ import annotations

import html
import re
from html.parser import HTMLParser

_HTML_TAG = re.compile(
    r"</?(p|h[1-6]|div|img|ul|ol|blockquote|span|br|strong|em|li|table|pre|mark|a)\b", re.I
)
_BLOCK_TAGS = frozenset(
    {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "tr", "pre", "th", "td"}
)


def looks_like_html(content: str) -> bool:
    return bool(_HTML_TAG.search(content or ""))


def sections_to_content(sections: list[dict] | None) -> str:
    blocks: list[str] = []
    for section in sections or []:
        heading = (section.get("heading") or "").strip()
        body = (section.get("content") or "").strip()
        if heading and body:
            blocks.append(f"## {heading}\n\n{body}")
        elif heading:
            blocks.append(f"## {heading}")
        elif body:
            blocks.append(body)
    return "\n\n".join(blocks)


def _paragraphs_html(body: str) -> str:
    blocks = [b.strip() for b in re.split(r"\n{2,}", body) if b.strip()]
    return "".join(f"<p>{html.escape(block).replace(chr(10), '<br>')}</p>" for block in blocks)


def sections_to_html(sections: list[dict] | None) -> str:
    """Sections -> real editor HTML directly, mirroring the frontend's
    toEditorHtml() markdown-fallback conversion (apps/web/lib/articleHtml.ts)
    so generated content is HTML from the moment it's saved, not markdown-ish
    text the client upconverts on first load. That upconversion looks
    identical to the researcher either way, but a raw <sup> citation marker
    embedded in markdown-ish text would get HTML-escaped by it and show up
    as literal text instead of rendering — attach_citations needs this to
    run on real HTML (specs/007-citations-references)."""
    blocks: list[str] = []
    for section in sections or []:
        heading = (section.get("heading") or "").strip()
        body = (section.get("content") or "").strip()
        if heading:
            blocks.append(f"<h2>{html.escape(heading)}</h2>")
        if body:
            blocks.append(_paragraphs_html(body))
    return "".join(blocks)


class _PlainTextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "br":
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in _BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        self.parts.append(data)


def html_to_plain_text(content: str) -> str:
    parser = _PlainTextExtractor()
    parser.feed(content or "")
    return re.sub(r"\n{3,}", "\n\n", "".join(parser.parts)).strip()


class _MarkdownishExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.out: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"h1", "h2", "h3", "h4"}:
            self.out.append("\n## ")
        elif tag == "br":
            self.out.append("\n")
        elif tag == "p":
            self.out.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"p", "h1", "h2", "h3", "h4", "li"}:
            self.out.append("\n")

    def handle_data(self, data: str) -> None:
        self.out.append(data)


def html_to_markdownish(content: str) -> str:
    parser = _MarkdownishExtractor()
    parser.feed(content or "")
    return "".join(parser.out)


def content_to_sections(content: str) -> list[dict]:
    text = (content or "").strip()
    if not text:
        return []
    if looks_like_html(text):
        text = html_to_markdownish(text)

    lines = text.split("\n")
    sections: list[dict] = []
    heading = ""
    body_lines: list[str] = []

    def flush() -> None:
        body = "\n".join(body_lines).strip()
        if heading or body:
            sections.append({"heading": heading or "Draft", "content": body})

    for line in lines:
        if line.startswith("## "):
            flush()
            heading = line[3:].strip()
            body_lines = []
        else:
            body_lines.append(line)
    flush()
    return sections


def _iter_decoded_pieces(html_content: str) -> list[tuple[int, int, str]]:
    pieces: list[tuple[int, int, str]] = []
    i = 0
    n = len(html_content)
    while i < n:
        ch = html_content[i]
        if ch == "<":
            j = html_content.find(">", i)
            if j < 0:
                break
            raw = html_content[i + 1 : j]
            name = raw.split(None, 1)[0].lower().lstrip("/") if raw else ""
            name = name.rstrip("/")
            is_end = raw.startswith("/")
            if name == "br" or (is_end and name in _BLOCK_TAGS):
                pieces.append((i, j + 1, "\n"))
            i = j + 1
            continue
        if ch == "&":
            semi = html_content.find(";", i, i + 12)
            if semi != -1:
                pieces.append((i, semi + 1, html.unescape(html_content[i : semi + 1])))
                i = semi + 1
                continue
        pieces.append((i, i + 1, ch))
        i += 1
    return pieces


def _normalize_ws(s: str) -> tuple[str, list[int]]:
    """Collapse runs of whitespace to a single space and trim the ends.

    Returns the normalized string alongside a list mapping each of its
    indices back to the matching offset in `s`, so a match found in the
    normalized text can be translated back to the original.
    """
    out_chars: list[str] = []
    index_map: list[int] = []
    in_ws = True  # drop leading whitespace like a trailing one
    for i, ch in enumerate(s):
        if ch.isspace():
            if in_ws:
                continue
            out_chars.append(" ")
            index_map.append(i)
            in_ws = True
        else:
            out_chars.append(ch)
            index_map.append(i)
            in_ws = False
    while out_chars and out_chars[-1] == " ":
        out_chars.pop()
        index_map.pop()
    return "".join(out_chars), index_map


def find_plain_text_span(html_content: str, needle: str) -> tuple[int, int] | None:
    if not needle:
        return None
    pieces = _iter_decoded_pieces(html_content)
    text = "".join(piece[2] for piece in pieces)
    pos = text.find(needle)
    match_len = len(needle)
    if pos < 0:
        stripped = needle.strip()
        pos = text.find(stripped)
        match_len = len(stripped)
    if pos < 0:
        # A blank line collapsing, a trailing space, or similar incidental
        # whitespace drift between when the passage was selected and now
        # shouldn't sink an otherwise-valid match — fall back to comparing
        # with runs of whitespace collapsed before giving up entirely.
        norm_text, index_map = _normalize_ws(text)
        norm_needle, _ = _normalize_ws(needle)
        if norm_needle:
            norm_pos = norm_text.find(norm_needle)
            if norm_pos >= 0:
                pos = index_map[norm_pos]
                match_len = index_map[norm_pos + len(norm_needle) - 1] + 1 - pos
    if pos < 0:
        return None

    target_end = pos + match_len
    seen = 0
    start_html: int | None = None
    end_html: int | None = None
    for html_start, html_end, decoded in pieces:
        next_seen = seen + len(decoded)
        if start_html is None and next_seen > pos:
            start_html = html_start
        if seen < target_end <= next_seen:
            end_html = html_end
            break
        seen = next_seen
    if start_html is None or end_html is None:
        return None
    return start_html, end_html


def insert_after_passage(content: str, selected_passage: str, suggestion: str) -> str | None:
    """Insert suggestion after the first occurrence of the selected passage."""
    if not selected_passage:
        return None
    if looks_like_html(content):
        span = find_plain_text_span(content, selected_passage)
        if span is None:
            idx = content.find(selected_passage)
            if idx < 0:
                return None
            end = idx + len(selected_passage)
        else:
            end = span[1]
        insertion = suggestion if looks_like_html(suggestion) else html.escape(suggestion)
        return content[:end] + insertion + content[end:]

    idx = content.find(selected_passage)
    if idx < 0:
        return None
    end = idx + len(selected_passage)
    return content[:end] + suggestion + content[end:]
