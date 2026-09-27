"""The page of a paper a passage appears on (specs/010-cross-project-search,
FR-008, SC-005). Passages don't record a page: parsing turns the whole PDF
into one markdown document before chunking. So the page is found when a
search runs, by looking for the passage's words in the original PDF's page
text. Nothing is stored, and no paper is re-processed.

PyMuPDF reads the pages, the same library that produced the passage text,
so the two agree closely. Both sides are reduced to letters and digits only
(after NFKC and case-folding). That makes line breaks, hyphenation,
ligatures ("ﬁ"), curly quotes and dashes irrelevant. Several phrases from
the passage are tried in turn, and the first phrase found on exactly one page
decides. A heading repeated in a table of contents or a running header
matches several pages and is skipped in favour of a unique phrase from the
body. When no phrase is unique, the earliest page wins.
"""

from __future__ import annotations

import logging
import unicodedata
from collections.abc import Sequence
from functools import lru_cache
from pathlib import Path

logger = logging.getLogger("ic_research.search")

PHRASE_WORDS = 8
PHRASE_STEP = 4
MAX_PHRASES = 8
# Shorter normalized phrases are too likely to occur by chance.
MIN_PHRASE_CHARS = 20


def normalize(text: str) -> str:
    folded = unicodedata.normalize("NFKC", text or "").casefold()
    return "".join(ch for ch in folded if ch.isalnum())


def _phrases(passage_text: str) -> list[str]:
    words = (passage_text or "").split()
    phrases: list[str] = []
    for start in range(0, max(1, len(words)), PHRASE_STEP):
        phrase = normalize(" ".join(words[start : start + PHRASE_WORDS]))
        if len(phrase) >= MIN_PHRASE_CHARS and phrase not in phrases:
            phrases.append(phrase)
        if len(phrases) >= MAX_PHRASES or start + PHRASE_WORDS >= len(words):
            break
    return phrases


def find_page(page_texts: Sequence[str], passage_text: str) -> int | None:
    """1-based page among `page_texts` (already normalized) holding the
    passage, or None."""
    earliest: int | None = None
    for phrase in _phrases(passage_text):
        pages = [number for number, text in enumerate(page_texts, start=1) if phrase in text]
        if len(pages) == 1:
            return pages[0]
        if pages and (earliest is None or pages[0] < earliest):
            earliest = pages[0]
    return earliest


@lru_cache(maxsize=32)
def _page_texts(path: str, mtime_ns: int) -> tuple[str, ...]:
    """Normalized text of every page. Cached per file *version*: mtime_ns
    is part of the key, so a replaced file is read afresh."""
    import fitz  # PyMuPDF

    with fitz.open(path) as doc:
        return tuple(normalize(page.get_text("text")) for page in doc)


def page_texts(path: Path) -> tuple[str, ...] | None:
    try:
        return _page_texts(str(path), path.stat().st_mtime_ns)
    except FileNotFoundError:
        return None
    except Exception:  # noqa: BLE001 - an unreadable PDF just means "no page"
        logger.warning("Could not read pages of %s", path, exc_info=True)
        return None


def page_of(document_id, source_filename: str, passage_text: str) -> int | None:
    """The page of the paper's original PDF holding the passage, or None
    for non-PDFs, missing files, or no match. Synchronous and CPU-bound:
    call it from a worker thread."""
    if not (source_filename or "").lower().endswith(".pdf"):
        return None
    from app.api.documents import original_file_path  # lazy: avoids an import cycle

    texts = page_texts(original_file_path(document_id, source_filename))
    if not texts:
        return None
    return find_page(texts, passage_text)
