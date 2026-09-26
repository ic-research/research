"""Tests for app.articles.citations.attach_citations — the deterministic
substring-matching step that attaches numbered citations after generate/
revise, never by asking the writer (specs/007-citations-references)."""

from app.articles.citations import attach_citations

LONG_TEXT_A = "Mixture-of-Experts models route tokens to a sparse subset of experts."
LONG_TEXT_B = "Ternary quantization represents weights using only three levels."


def excerpt(id_, document_id, page, quoted_text):
    return {"id": id_, "document_id": document_id, "page": page, "quoted_text": quoted_text}


def test_no_excerpts_leaves_content_unchanged():
    content = f"<p>{LONG_TEXT_A}</p>"
    new_content, references = attach_citations(content, [])
    assert new_content == content
    assert references == []


def test_no_matching_excerpt_produces_no_citation():
    content = "<p>Something entirely unrelated.</p>"
    excerpts = [excerpt("e1", "doc1", 1, LONG_TEXT_A)]
    new_content, references = attach_citations(content, excerpts)
    assert new_content == content
    assert references == []


def test_single_match_inserts_one_citation_and_reference():
    content = f"<p>{LONG_TEXT_A}</p>"
    excerpts = [excerpt("e1", "doc1", 3, LONG_TEXT_A)]

    new_content, references = attach_citations(content, excerpts)

    assert 'data-citation="1"' in new_content
    assert 'data-doc="doc1"' in new_content
    assert 'data-page="3"' in new_content
    assert new_content.startswith(f"<p>{LONG_TEXT_A}<span")
    assert references == [
        {"number": 1, "document_id": "doc1", "page": 3, "snippet": LONG_TEXT_A, "source_excerpt_id": "e1"}
    ]


def test_citation_numbers_follow_first_appearance_order_not_excerpt_list_order():
    content = f"<p>{LONG_TEXT_B}</p><p>{LONG_TEXT_A}</p>"
    # Excerpt list order is A, B — but B appears first in the content.
    excerpts = [
        excerpt("e-a", "doc-a", 1, LONG_TEXT_A),
        excerpt("e-b", "doc-b", 2, LONG_TEXT_B),
    ]

    _, references = attach_citations(content, excerpts)

    numbers_by_excerpt = {r["source_excerpt_id"]: r["number"] for r in references}
    assert numbers_by_excerpt["e-b"] == 1
    assert numbers_by_excerpt["e-a"] == 2


def test_excerpt_matching_twice_produces_only_one_citation():
    content = f"<p>{LONG_TEXT_A}</p><p>Restating: {LONG_TEXT_A}</p>"
    excerpts = [excerpt("e1", "doc1", 1, LONG_TEXT_A)]

    new_content, references = attach_citations(content, excerpts)

    assert len(references) == 1
    assert new_content.count('data-citation="1"') == 1


def test_excerpts_below_minimum_length_are_never_cited():
    content = "<p>Short.</p>"
    excerpts = [excerpt("e1", "doc1", 1, "Short.")]

    new_content, references = attach_citations(content, excerpts)

    assert new_content == content
    assert references == []


def test_matching_tolerates_whitespace_drift_between_blocks():
    # Mirrors the same whitespace-drift scenario already regression-tested
    # for insert_after_passage in test_article_markdown.py.
    content = "<p>Line one.</p>\n<p>Line two of the passage here.</p>"
    excerpts = [excerpt("e1", "doc1", 1, "Line one.\nLine two of the passage here.")]

    new_content, references = attach_citations(content, excerpts)

    assert len(references) == 1
    assert "data-citation" in new_content


def test_multiple_distinct_excerpts_each_get_their_own_citation():
    content = f"<p>{LONG_TEXT_A}</p><p>{LONG_TEXT_B}</p>"
    excerpts = [
        excerpt("e-a", "doc-a", 1, LONG_TEXT_A),
        excerpt("e-b", "doc-b", 2, LONG_TEXT_B),
    ]

    new_content, references = attach_citations(content, excerpts)

    assert len(references) == 2
    assert {r["number"] for r in references} == {1, 2}
    assert new_content.count("data-citation") == 2
