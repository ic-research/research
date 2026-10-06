"""Citations and the References section in Markdown and Word exports
(specs/011-author-year-citations, T009, FR-010)."""

import io
import uuid

import pytest
from docx import Document as DocxDocument

from app.articles.citation_style import Paper, citation_display
from app.articles.export import html_to_docx, html_to_markdown

ATTENTION = str(uuid.UUID(int=1))
LMCS = str(uuid.UUID(int=2))
REMOVED = str(uuid.UUID(int=3))

PAPERS = [
    Paper(
        id=ATTENTION,
        title="Attention Is All You Need",
        authors=[
            {"family": "Vaswani", "given": "Ashish"},
            {"family": "Shazeer", "given": "Noam"},
        ],
        year=2017,
        arxiv_id="1706.03762",
    ),
    Paper(
        id=LMCS,
        title="Deciding Equations in the Time Warp Algebra",
        authors=[{"family": "van Gool", "given": "Sam"}],
        year=2024,
        # A DOI with parentheses of its own.
        doi="10.46298/lmcs-20(1:8)2024",
    ),
]


def marker(number, document_id, page):
    return (
        f'<span class="citation" data-citation="{number}" data-doc="{document_id}" '
        f'data-page="{page}">[{number}]</span>'
    )


HTML = (
    f"<h2>Intro</h2><p>Attention suffices.{marker(1, ATTENTION, 3)} "
    f"Warps are decidable{marker(2, LMCS, 7)}, as is this{marker(3, REMOVED, 2)}.</p>"
    f"<p>(See also{marker(4, ATTENTION, 9)})</p>"
)
REFERENCES = [
    {"number": 1, "document_id": ATTENTION, "page": 3},
    {"number": 2, "document_id": LMCS, "page": 7},
    {"number": 3, "document_id": REMOVED, "page": 2},
    {"number": 4, "document_id": ATTENTION, "page": 9},
]


def display(style):
    return citation_display(style, REFERENCES, PAPERS)


def markdown(style, html=HTML, references=True):
    shown = display(style) if references else citation_display(style, [], PAPERS)
    return html_to_markdown(html, title="Draft", style=style, display=shown)


def docx_paragraphs(style, html=HTML, references=True):
    shown = display(style) if references else citation_display(style, [], PAPERS)
    doc = DocxDocument(io.BytesIO(html_to_docx(html, title="Draft", style=style, display=shown)))
    return doc


# Markdown -------------------------------------------------------------------


def test_author_year_labels_replace_the_numbers_in_markdown():
    md = markdown("author_year")
    assert "Attention suffices. (Vaswani & Shazeer, 2017, p. 3)" in md
    assert "Warps are decidable (van Gool, 2024, p. 7)," in md
    assert "as is this (source removed, p. 2)." in md
    # After a word, a space; directly after an opening bracket, none.
    assert "(See also (Vaswani & Shazeer, 2017, p. 9))" in md
    tight = html_to_markdown(
        f"<p>Results ({marker(1, ATTENTION, 3)}) hold.</p>",
        style="author_year",
        display=display("author_year"),
    )
    assert "Results ((Vaswani & Shazeer, 2017, p. 3)) hold." in tight
    assert "[1]" not in md and "\\[1\\]" not in md.split("## References")[0]


def test_numbered_citations_stay_numbers_escaped_for_markdown():
    md = markdown("numbered").split("## References")[0]
    # Escaped so "[2](…)" can never turn into a link; it renders as "[2]".
    assert "Attention suffices.\\[1\\] Warps are decidable\\[2\\]," in md
    assert "(Vaswani" not in md


def test_markdown_ends_with_author_year_references_in_order():
    md = markdown("author_year")
    body, references = md.split("\n\n## References\n\n")
    assert body.startswith("# Draft\n\n## Intro")
    assert references.split("\n\n") == [
        "van Gool, S. (2024). Deciding Equations in the Time Warp Algebra. "
        "[https://doi.org/10.46298/lmcs-20(1:8)2024](<https://doi.org/10.46298/lmcs-20(1:8)2024>)",
        "Vaswani, A., & Shazeer, N. (2017). Attention Is All You Need. "
        "[arXiv:1706.03762](<https://arxiv.org/abs/1706.03762>)",
        "Source removed from this project.",
    ]


def test_markdown_numbered_references_are_one_per_number_with_its_page():
    references = markdown("numbered").split("\n\n## References\n\n")[1].split("\n\n")
    assert [line.split(" ")[0] for line in references] == [
        "\\[1\\]",
        "\\[2\\]",
        "\\[3\\]",
        "\\[4\\]",
    ]
    assert references[0].endswith("[arXiv:1706.03762](<https://arxiv.org/abs/1706.03762>) (p. 3)")
    assert references[2] == "\\[3\\] Source removed from this project. (p. 2)"
    assert references[3].endswith("(p. 9)")


@pytest.mark.parametrize("style", ["numbered", "author_year"])
def test_no_citations_no_references_section(style):
    md = markdown(style, html="<p>No sources yet.</p>", references=False)
    assert md == "# Draft\n\nNo sources yet."
    doc = docx_paragraphs(style, html="<p>No sources yet.</p>", references=False)
    assert "References" not in [p.text for p in doc.paragraphs]


def test_markdown_special_characters_in_entries_are_escaped():
    paper = Paper(
        id=ATTENTION,
        title="Using *stars* and [brackets]",
        authors=[{"family": "Ng_Lee"}],
        year=2020,
    )
    shown = citation_display(
        "author_year", [{"number": 1, "document_id": ATTENTION, "page": 1}], [paper]
    )
    md = html_to_markdown(f"<p>x{marker(1, ATTENTION, 1)}</p>", style="author_year", display=shown)
    assert "Ng\\_Lee. (2020). Using \\*stars\\* and \\[brackets\\]." in md
    assert "(Ng\\_Lee, 2020, p. 1)" in md


def test_a_marker_that_doesnt_parse_keeps_its_own_text():
    html = '<p>Odd<span class="citation" data-citation="x" data-doc="nope">[?]</span>.</p>'
    md = html_to_markdown(html, style="author_year", display=display("author_year"))
    assert "Odd[?]." in md.split("## References")[0]


def test_text_after_a_marker_is_kept():
    md = markdown("author_year")
    assert "Warps are decidable" in md and ", as is this" in md


def test_without_display_exports_behave_as_before():
    md = html_to_markdown(f"<p>Hi{marker(1, ATTENTION, 3)}</p>")
    assert md == "Hi\\[1\\]"


# Word -----------------------------------------------------------------------


def body_text(doc):
    texts = [p.text for p in doc.paragraphs]
    return texts[: texts.index("References")] if "References" in texts else texts


def test_word_labels_and_references_heading():
    doc = docx_paragraphs("author_year")
    body = "\n".join(body_text(doc))
    assert "Attention suffices. (Vaswani & Shazeer, 2017, p. 3)" in body
    assert "as is this (source removed, p. 2)." in body
    assert "[1]" not in body
    heading = next(p for p in doc.paragraphs if p.text == "References")
    assert heading.style.name == "Heading 2"


def test_word_references_have_real_hyperlinks():
    doc = docx_paragraphs("author_year")
    texts = [p.text for p in doc.paragraphs]
    references = texts[texts.index("References") + 1 :]
    assert references[0].startswith(
        "van Gool, S. (2024). Deciding Equations in the Time Warp Algebra. "
    )
    assert references[-1] == "Source removed from this project."
    targets = sorted(
        rel.target_ref for rel in doc.part.rels.values() if rel.reltype.endswith("/hyperlink")
    )
    assert targets == [
        "https://arxiv.org/abs/1706.03762",
        "https://doi.org/10.46298/lmcs-20(1:8)2024",
    ]
    # The link text is in the paragraph, inside a w:hyperlink element.
    first = next(p for p in doc.paragraphs if p.text.startswith("van Gool"))
    assert first._p.findall(
        ".//{http://schemas.openxmlformats.org/wordprocessingml/2006/main}hyperlink"
    )
    assert first.text.endswith("https://doi.org/10.46298/lmcs-20(1:8)2024")


def test_word_numbered_references_carry_labels_and_pages():
    doc = docx_paragraphs("numbered")
    texts = [p.text for p in doc.paragraphs]
    references = texts[texts.index("References") + 1 :]
    assert [r.split(" ")[0] for r in references] == ["[1]", "[2]", "[3]", "[4]"]
    assert references[0].endswith("arXiv:1706.03762 (p. 3)")
    assert "Attention suffices.[1]" in "\n".join(body_text(doc))
