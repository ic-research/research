"""PDF/Docx -> normalized Markdown (FR-001, FR-004; platform research.md §1).

Both parsers funnel into the same normalized-Markdown shape so app/ingestion/chunk.py
stays format-agnostic.
"""
import io


class ParseError(Exception):
    """Raised for a corrupted, password-protected, or textless document (FR-004)."""


def _extract_pdf_markdown(file_bytes: bytes) -> tuple[str, int]:
    import fitz  # PyMuPDF
    import pymupdf4llm

    try:
        doc = fitz.open(stream=file_bytes, filetype="pdf")
    except Exception as exc:  # noqa: BLE001 - PyMuPDF raises generic Exception on bad input
        raise ParseError(f"Could not open PDF: it may be corrupted. ({exc})") from exc

    if doc.is_encrypted and not doc.authenticate(""):
        raise ParseError("This PDF is password-protected and cannot be read.")

    try:
        markdown = pymupdf4llm.to_markdown(doc)
    except Exception as exc:  # noqa: BLE001
        raise ParseError(f"Could not extract text from this PDF. ({exc})") from exc

    page_count = doc.page_count
    doc.close()

    if not markdown.strip():
        raise ParseError(
            "No extractable text was found — this looks like a scanned/image-only PDF, "
            "which isn't supported yet."
        )

    return markdown, page_count


def parse_pdf(file_bytes: bytes) -> tuple[str, int]:
    """Returns (normalized_markdown, page_count). Raises ParseError on failure."""
    return _extract_pdf_markdown(file_bytes)


# Roughly 500 words per page is a common estimate for a body-text page; Docx has
# no fixed pagination, so this only feeds the page-count size guard (FR-001).
_WORDS_PER_ESTIMATED_PAGE = 500


def parse_docx(file_bytes: bytes) -> tuple[str, int]:
    """Returns (normalized_markdown, estimated_page_count). Raises ParseError on failure."""
    import docx

    try:
        document = docx.Document(io.BytesIO(file_bytes))
    except Exception as exc:  # noqa: BLE001
        raise ParseError(f"Could not open this Docx file: it may be corrupted. ({exc})") from exc

    lines: list[str] = []
    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        if not text:
            continue
        style = (paragraph.style.name or "").lower() if paragraph.style else ""
        if style.startswith("heading 1"):
            lines.append(f"# {text}")
        elif style.startswith("heading"):
            lines.append(f"## {text}")
        else:
            lines.append(text)

    markdown = "\n\n".join(lines)
    if not markdown.strip():
        raise ParseError("No extractable text was found in this Docx file.")

    word_count = len(markdown.split())
    estimated_pages = max(1, -(-word_count // _WORDS_PER_ESTIMATED_PAGE))
    return markdown, estimated_pages


def parse_document(file_bytes: bytes, filename: str) -> tuple[str, int]:
    """Dispatches to parse_pdf/parse_docx by file extension."""
    lowered = filename.lower()
    if lowered.endswith(".pdf"):
        return parse_pdf(file_bytes)
    if lowered.endswith(".docx"):
        return parse_docx(file_bytes)
    raise ParseError(f"Unsupported file type: {filename}")
