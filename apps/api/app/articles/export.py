"""Article export: HTML content → Docx or Markdown file download.

PDF export is handled client-side via window.print() with a print
stylesheet — no server-side PDF renderer needed (Principle VII).
"""

from __future__ import annotations

import io
import re
import uuid
from collections.abc import Callable
from html.parser import HTMLParser

from docx import Document as DocxDocument
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

from app.articles.citation_style import (
    CitationDisplay,
    CitationStyle,
    Entry,
    GroupMarker,
    group_citations,
)

REFERENCES_HEADING = "References"


class _Citations:
    """Swaps citation markers (<span class="citation" data-citation=N
    data-doc=… data-page=…>[N]</span>) for their labels in the article's
    style (specs/011-author-year-citations, FR-010), merging a run of
    adjacent markers into one group (specs/012-merged-citations): "[1, 2]",
    "(Ng, 2019, p. 2; Vaswani et al., 2017, p. 3)". Whitespace between
    markers of a run is dropped; anything else ends the run. A marker whose
    attributes don't parse keeps its own text.

    The converter routes its parser events here first (`start`, `end`,
    `data` return True when they were consumed) and calls `flush()` when the
    document ends; `emit` writes text and `before` is the text written so
    far on the current line, for spacing."""

    def __init__(
        self,
        style: CitationStyle,
        display: CitationDisplay | None,
        emit: Callable[[str], None],
        before: Callable[[], str],
        escape: Callable[[str], str] = lambda text: text,
    ) -> None:
        self.style = style
        self.names = (display or {}).get("names", {})
        # References order, which author-year groups follow (spec 012, FR-002).
        self.order = {
            str(entry["document_id"]): rank
            for rank, entry in enumerate((display or {}).get("entries", []))
        }
        self._emit = emit
        self._before = before
        self._escape = escape
        self._depth = 0  # inside a marker: its own text is skipped
        self._run: list[GroupMarker] = []
        self._held = ""  # whitespace after the run's last marker

    def start(self, tag: str, attrs: list[tuple[str, str | None]]) -> bool:
        if self._depth:
            if tag == "span":
                self._depth += 1
            return True
        marker = self._marker(tag, attrs)
        if marker is None:
            self.flush()
            return False
        # Whitespace between two markers of a run isn't written.
        self._held = ""
        self._run.append(marker)
        self._depth = 1
        return True

    def end(self, tag: str) -> bool:
        if self._depth:
            if tag == "span":
                self._depth -= 1
            return True
        self.flush()
        return False

    def data(self, text: str) -> bool:
        if self._depth:
            return True
        if self._run and not text.strip():
            self._held += text
            return True
        self.flush()
        return False

    def flush(self) -> None:
        """Write the pending run, then the whitespace that followed it."""
        if not self._run:
            return
        segments = group_citations(self._run, self.style, self.names, self.order)
        label = self._escape("".join(segment["text"] for segment in segments))
        self._emit(_spaced(label, self._before()))
        held, self._run, self._held = self._held, [], ""
        if held:
            self._emit(held)

    @staticmethod
    def _marker(tag: str, attrs: list[tuple[str, str | None]]) -> GroupMarker | None:
        values = dict(attrs)
        if tag != "span" or "citation" not in (values.get("class") or "").split():
            return None
        try:
            return {
                "number": int(values.get("data-citation") or ""),
                "document_id": str(uuid.UUID(values.get("data-doc") or "")),
                "page": int(values.get("data-page") or ""),
            }
        except ValueError:
            return None


def _spaced(label: str, before: str) -> str:
    """An author-year label reads as its own words: "…suffices (Vaswani et
    al., 2017, p. 3)", not "suffices(Vaswani…". "[1]" stays attached."""
    if label.startswith("(") and before and not before[-1].isspace() and before[-1] not in "([":
        return " " + label
    return label


# ---------------------------------------------------------------------------
# HTML → Markdown
# ---------------------------------------------------------------------------

_BLOCK_TAGS = frozenset(
    {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "tr", "pre", "th", "td"}
)


class _MarkdownConverter(HTMLParser):
    """Best-effort HTML → Markdown for Tiptap editor output."""

    def __init__(self, style: CitationStyle, display: CitationDisplay | None) -> None:
        super().__init__()
        self.out: list[str] = []
        self.citations = _Citations(
            style,
            display,
            emit=self.out.append,
            before=lambda: "".join(self.out[-1:]),
            escape=_escape_markdown,
        )
        self._tag_stack: list[str] = []
        self._in_pre = False
        self._list_stack: list[str] = []  # "ul" or "ol"
        self._ol_counter: list[int] = []
        self._href: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self.citations.start(tag, attrs):
            return
        attr_dict = dict(attrs)
        self._tag_stack.append(tag)

        if tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            level = int(tag[1])
            self.out.append("\n" + "#" * level + " ")
        elif tag == "p":
            self.out.append("\n")
        elif tag == "br":
            self.out.append("\n")
        elif tag == "strong" or tag == "b":
            self.out.append("**")
        elif tag == "em" or tag == "i":
            self.out.append("*")
        elif tag == "s" or tag == "del":
            self.out.append("~~")
        elif tag == "u":
            pass  # markdown has no underline; keep text as-is
        elif tag == "code" and not self._in_pre:
            self.out.append("`")
        elif tag == "pre":
            self._in_pre = True
            self.out.append("\n```\n")
        elif tag == "blockquote":
            self.out.append("\n> ")
        elif tag == "ul":
            self._list_stack.append("ul")
        elif tag == "ol":
            self._list_stack.append("ol")
            self._ol_counter.append(0)
        elif tag == "li":
            indent = "  " * max(0, len(self._list_stack) - 1)
            if self._list_stack and self._list_stack[-1] == "ol":
                self._ol_counter[-1] += 1
                self.out.append(f"\n{indent}{self._ol_counter[-1]}. ")
            else:
                self.out.append(f"\n{indent}- ")
        elif tag == "a":
            self._href = attr_dict.get("href")
            self.out.append("[")
        elif tag == "img":
            src = attr_dict.get("src", "")
            alt = attr_dict.get("alt", "")
            self.out.append(f"\n![{alt}]({src})\n")
        elif tag == "hr":
            self.out.append("\n---\n")
        elif tag == "sup":
            self.out.append("^")
        elif tag == "sub":
            self.out.append("~")
        elif tag == "mark":
            self.out.append("==")
        elif tag == "table":
            self.out.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if self.citations.end(tag):
            return
        if self._tag_stack and self._tag_stack[-1] == tag:
            self._tag_stack.pop()

        if tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            self.out.append("\n")
        elif tag == "p":
            self.out.append("\n")
        elif tag == "strong" or tag == "b":
            self.out.append("**")
        elif tag == "em" or tag == "i":
            self.out.append("*")
        elif tag == "s" or tag == "del":
            self.out.append("~~")
        elif tag == "code" and not self._in_pre:
            self.out.append("`")
        elif tag == "pre":
            self._in_pre = False
            self.out.append("\n```\n")
        elif tag == "blockquote":
            self.out.append("\n")
        elif tag == "ul":
            if self._list_stack:
                self._list_stack.pop()
            self.out.append("\n")
        elif tag == "ol":
            if self._list_stack:
                self._list_stack.pop()
            if self._ol_counter:
                self._ol_counter.pop()
            self.out.append("\n")
        elif tag == "li":
            pass
        elif tag == "a":
            href = self._href or ""
            self.out.append(f"]({href})")
            self._href = None
        elif tag == "mark":
            self.out.append("==")
        elif tag == "tr":
            self.out.append("|\n")
        elif tag in {"th", "td"}:
            self.out.append(" | ")

    def handle_data(self, data: str) -> None:
        if not self.citations.data(data):
            self.out.append(data)


_MARKDOWN_SPECIAL = re.compile(r"([\\`*_\[\]<>])")


def _escape_markdown(text: str) -> str:
    return _MARKDOWN_SPECIAL.sub(r"\\\1", text)


def _markdown_entry(entry: Entry) -> str:
    parts = [_escape_markdown(entry["label"] or ""), _escape_markdown(entry["text"])]
    if entry["link"]:
        # <…> keeps a DOI's own parentheses inside the link (CommonMark).
        parts.append(f"[{_escape_markdown(entry['link']['label'])}](<{entry['link']['url']}>)")
    if entry["page"] is not None:
        parts.append(f"(p. {entry['page']})")
    return " ".join(part for part in parts if part)


def html_to_markdown(
    html_content: str,
    title: str = "",
    *,
    style: CitationStyle = "numbered",
    display: CitationDisplay | None = None,
) -> str:
    """Convert Tiptap HTML article content to Markdown, with citations in
    `style` and, when there are any, a References section (FR-010)."""
    converter = _MarkdownConverter(style, display)
    converter.feed(html_content or "")
    converter.close()
    converter.citations.flush()
    body = re.sub(r"\n{3,}", "\n\n", "".join(converter.out)).strip()
    entries = (display or {}).get("entries") or []
    if entries:
        references = "\n\n".join(_markdown_entry(entry) for entry in entries)
        body = f"{body}\n\n## {REFERENCES_HEADING}\n\n{references}"
    if title:
        return f"# {title}\n\n{body}"
    return body


# ---------------------------------------------------------------------------
# HTML → Docx
# ---------------------------------------------------------------------------

class _DocxBuilder(HTMLParser):
    """Converts Tiptap HTML into a python-docx Document."""

    def __init__(
        self, doc: DocxDocument, style: CitationStyle, display: CitationDisplay | None
    ) -> None:
        super().__init__()
        self.citations = _Citations(
            style, display, emit=self._add_run, before=lambda: self._current_para.text
        )
        self.doc = doc
        self._tag_stack: list[str] = []
        self._current_para = doc.add_paragraph()
        self._pending_bold = False
        self._pending_italic = False
        self._pending_underline = False
        self._pending_strike = False
        self._in_heading: str | None = None
        self._list_stack: list[str] = []
        self._ol_counter: list[int] = []

    def _new_para(self, style: str | None = None) -> None:
        self._current_para = self.doc.add_paragraph(style=style)

    def _add_run(self, text: str) -> None:
        run = self._current_para.add_run(text)
        if self._pending_bold:
            run.bold = True
        if self._pending_italic:
            run.italic = True
        if self._pending_underline:
            run.underline = True
        if self._pending_strike:
            run.font.strike = True

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self.citations.start(tag, attrs):
            return
        self._tag_stack.append(tag)

        if tag == "h1":
            self._new_para("Heading 1")
            self._in_heading = tag
        elif tag == "h2":
            self._new_para("Heading 2")
            self._in_heading = tag
        elif tag == "h3":
            self._new_para("Heading 3")
            self._in_heading = tag
        elif tag in {"h4", "h5", "h6"}:
            self._new_para("Heading 3")
            self._in_heading = tag
        elif tag == "p":
            self._new_para()
        elif tag == "br":
            self._add_run("\n")
        elif tag in {"strong", "b"}:
            self._pending_bold = True
        elif tag in {"em", "i"}:
            self._pending_italic = True
        elif tag == "u":
            self._pending_underline = True
        elif tag in {"s", "del"}:
            self._pending_strike = True
        elif tag == "ul":
            self._list_stack.append("ul")
        elif tag == "ol":
            self._list_stack.append("ol")
            self._ol_counter.append(0)
        elif tag == "li":
            self._new_para("List Bullet" if (self._list_stack and self._list_stack[-1] == "ul") else "List Number")
        elif tag == "blockquote":
            self._new_para("Intense Quote")
        elif tag == "a":
            pass  # just keep the text
        elif tag == "img":
            attr_dict = dict(attrs)
            alt = attr_dict.get("alt", "")
            self._new_para()
            self._add_run(f"[Image: {alt}]" if alt else "[Image]")

    def handle_endtag(self, tag: str) -> None:
        if self.citations.end(tag):
            return
        if self._tag_stack and self._tag_stack[-1] == tag:
            self._tag_stack.pop()

        if tag in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            self._in_heading = None
        elif tag in {"strong", "b"}:
            self._pending_bold = False
        elif tag in {"em", "i"}:
            self._pending_italic = False
        elif tag == "u":
            self._pending_underline = False
        elif tag in {"s", "del"}:
            self._pending_strike = False
        elif tag == "ul":
            if self._list_stack:
                self._list_stack.pop()
        elif tag == "ol":
            if self._list_stack:
                self._list_stack.pop()
            if self._ol_counter:
                self._ol_counter.pop()

    def handle_data(self, data: str) -> None:
        if not self.citations.data(data):
            self._add_run(data)


def _add_hyperlink(paragraph, url: str, text: str) -> None:
    """python-docx has no hyperlink API: add the relationship and the
    w:hyperlink run by hand, styled like a link."""
    part = paragraph.part
    relationship = part.relate_to(url, RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("r:id"), relationship)
    run = OxmlElement("w:r")
    properties = OxmlElement("w:rPr")
    color = OxmlElement("w:color")
    color.set(qn("w:val"), "0563C1")
    underline = OxmlElement("w:u")
    underline.set(qn("w:val"), "single")
    properties.append(color)
    properties.append(underline)
    run.append(properties)
    text_element = OxmlElement("w:t")
    text_element.text = text
    text_element.set(qn("xml:space"), "preserve")
    run.append(text_element)
    hyperlink.append(run)
    paragraph._p.append(hyperlink)


def _add_references(doc: DocxDocument, entries: list[Entry]) -> None:
    doc.add_heading(REFERENCES_HEADING, level=2)
    for entry in entries:
        paragraph = doc.add_paragraph()
        paragraph.add_run(" ".join(p for p in (entry["label"], entry["text"]) if p))
        if entry["link"]:
            paragraph.add_run(" ")
            _add_hyperlink(paragraph, entry["link"]["url"], entry["link"]["label"])
        if entry["page"] is not None:
            paragraph.add_run(f" (p. {entry['page']})")


def html_to_docx(
    html_content: str,
    title: str = "",
    *,
    style: CitationStyle = "numbered",
    display: CitationDisplay | None = None,
) -> bytes:
    """Convert Tiptap HTML article content to a .docx file (bytes), with
    citations in `style` and, when there are any, a References section."""
    doc = DocxDocument()

    if title:
        doc.add_heading(title, level=0)

    builder = _DocxBuilder(doc, style, display)
    builder.feed(html_content or "")
    builder.close()
    builder.citations.flush()
    entries = (display or {}).get("entries") or []
    if entries:
        _add_references(doc, entries)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
