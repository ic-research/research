"""Article export: HTML content → Docx or Markdown file download.

PDF export is handled client-side via window.print() with a print
stylesheet — no server-side PDF renderer needed (Principle VII).
"""

from __future__ import annotations

import io
import re
from html.parser import HTMLParser

from docx import Document as DocxDocument


# ---------------------------------------------------------------------------
# HTML → Markdown
# ---------------------------------------------------------------------------

_BLOCK_TAGS = frozenset(
    {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "tr", "pre", "th", "td"}
)


class _MarkdownConverter(HTMLParser):
    """Best-effort HTML → Markdown for Tiptap editor output."""

    def __init__(self) -> None:
        super().__init__()
        self.out: list[str] = []
        self._tag_stack: list[str] = []
        self._in_pre = False
        self._list_stack: list[str] = []  # "ul" or "ol"
        self._ol_counter: list[int] = []
        self._href: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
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
        self.out.append(data)


def html_to_markdown(html_content: str, title: str = "") -> str:
    """Convert Tiptap HTML article content to Markdown."""
    converter = _MarkdownConverter()
    converter.feed(html_content or "")
    body = re.sub(r"\n{3,}", "\n\n", "".join(converter.out)).strip()
    if title:
        return f"# {title}\n\n{body}"
    return body


# ---------------------------------------------------------------------------
# HTML → Docx
# ---------------------------------------------------------------------------

class _DocxBuilder(HTMLParser):
    """Converts Tiptap HTML into a python-docx Document."""

    def __init__(self, doc: DocxDocument) -> None:
        super().__init__()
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
        self._add_run(data)


def html_to_docx(html_content: str, title: str = "") -> bytes:
    """Convert Tiptap HTML article content to a .docx file (bytes)."""
    doc = DocxDocument()

    if title:
        doc.add_heading(title, level=0)

    builder = _DocxBuilder(doc)
    builder.feed(html_content or "")

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
