"""Tests for app.search.pages (specs/010-cross-project-search, T005): the
page of a paper a passage is on. The pure matcher is tested on page texts
directly. Extraction is tested on PDFs generated here with PyMuPDF, so line
breaks and hyphenation come from a real PDF text layer."""

import os
import uuid

import fitz
import pytest

from app.search import pages
from app.search.pages import find_page, normalize, page_of

BODY = "Ternary quantization represents every weight with one of only three discrete levels"


def pages_of(*texts):
    return [normalize(text) for text in texts]


# --- the matcher ------------------------------------------------------------------


def test_normalize_keeps_only_letters_and_digits_in_any_script():
    assert normalize("Load-\nbalancing “losses” — 1.58-bit") == "loadbalancinglosses158bit"
    assert normalize("ﬁnal ﬂow") == "finalflow"  # ligatures
    # NFKC: math alphanumerics (as in formulas: "𝐖= 𝐖−𝜇"), full-width letters,
    # superscripts. casefold() alone leaves these as they are.
    assert normalize("𝐖 ＡＢ x²") == "wabx2"
    assert normalize("Über α-Quantisierung 三元") == "überαquantisierung三元"


def test_the_passage_is_found_on_its_page():
    texts = pages_of("Title page", "Intro text about experts", f"Method. {BODY}.", "References")
    assert find_page(texts, f"{BODY}, which saves memory.") == 3


@pytest.mark.parametrize(
    "page_text",
    [
        "Ternary quanti-\nzation represents every weight with one of only three discrete levels",
        "Ternary quantization represents\nevery weight with one of\nonly three discrete levels",
        "Ternary quantization represents every weight with one of only three discrete levels",
    ],
)
def test_hyphenation_and_line_breaks_on_the_page_dont_matter(page_text):
    assert find_page(pages_of("Cover", page_text), BODY) == 2


def test_ligatures_and_typographic_punctuation_dont_matter():
    texts = pages_of("Cover", "The ﬁnal results — “robust” — hold for eﬃcient 1.58-bit models")
    assert (
        find_page(texts, 'The final results - "robust" - hold for efficient 1.58 bit models') == 2
    )


def test_a_heading_repeated_in_the_contents_is_outvoted_by_the_body():
    # The heading is exactly the first 8-word phrase, and the contents page
    # has it too: that phrase isn't unique, so a later phrase from the body
    # has to decide.
    heading = "1. Introduction to Ternary Quantization and Scaling Laws"
    texts = pages_of(f"Contents {heading} ... 2", f"{heading} {BODY}")
    assert find_page(texts, f"{heading} {BODY}") == 2


def test_text_found_on_several_pages_only_opens_the_first():
    heading = "Ablation studies on the effect of sharpness scheduling"
    texts = pages_of("Cover", f"{heading} (see page 4)", "Other", f"{heading} results")
    assert find_page(texts, heading) == 2


def test_no_match_or_too_little_text_is_none():
    texts = pages_of("Cover", BODY)
    assert find_page(texts, "Something that appears nowhere in this paper at all") is None
    assert find_page(texts, "Ternary") is None  # too short to be distinctive
    assert find_page(texts, "") is None
    assert find_page([], BODY) is None


# --- real PDFs ------------------------------------------------------------------


def write_pdf(path, page_texts):
    doc = fitz.open()
    for text in page_texts:
        page = doc.new_page()
        page.insert_textbox(fitz.Rect(72, 72, 300, 700), text, fontsize=11)
    doc.save(path)
    doc.close()


@pytest.fixture
def originals(monkeypatch, tmp_path):
    """Points the app's document storage at tmp_path; returns a function
    that stores a PDF for a new document id."""
    from app.api import documents as documents_module

    monkeypatch.setattr(documents_module, "_ORIGINALS_DIR", tmp_path)
    pages._page_texts.cache_clear()

    def store(page_texts, filename="paper.pdf"):
        document_id = uuid.uuid4()
        path = documents_module.original_file_path(document_id, filename)
        path.parent.mkdir(parents=True)
        write_pdf(path, page_texts)
        return document_id, path

    return store


def test_a_real_pdf_page_is_found(originals):
    document_id, _ = originals(["Cover page", "Background on experts", f"{BODY} in practice."])
    assert page_of(document_id, "paper.pdf", BODY) == 3


def test_a_narrow_column_that_wraps_and_hyphenates_still_matches(originals):
    wrapped = (
        "Ternary quanti-\nzation represents every\nweight with one of only\nthree discrete levels"
    )
    document_id, _ = originals(["Cover", wrapped])
    assert page_of(document_id, "paper.pdf", BODY) == 2


def test_non_pdfs_and_missing_files_have_no_page(originals):
    document_id, path = originals(["Cover", BODY])
    assert page_of(document_id, "paper.docx", BODY) is None
    assert page_of(uuid.uuid4(), "paper.pdf", BODY) is None  # no such file


def test_page_texts_are_read_once_and_again_when_the_file_changes(originals, monkeypatch):
    document_id, path = originals(["Cover", BODY])
    opened = []
    real_open = fitz.open

    def counting_open(*args, **kwargs):
        if args:  # reading a file; fitz.open() with no path creates a new PDF
            opened.append(args[0])
        return real_open(*args, **kwargs)

    monkeypatch.setattr(fitz, "open", counting_open)

    assert page_of(document_id, "paper.pdf", BODY) == 2
    assert page_of(document_id, "paper.pdf", BODY) == 2
    assert len(opened) == 1  # cached

    write_pdf(path, [BODY, "Cover"])  # replaced: the passage is now on page 1
    stat = path.stat()
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000))
    assert page_of(document_id, "paper.pdf", BODY) == 1
    assert len(opened) == 2
