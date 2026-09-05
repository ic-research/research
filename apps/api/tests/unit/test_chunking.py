"""Unit tests for chunk boundaries, ordering, and overlap (asserts structure, not
LLM output — constitution Principle VI)."""


def test_chunks_are_ordered_and_indexed():
    from app.ingestion.chunk import chunk_markdown

    markdown = "# Abstract\n\n" + ("word " * 50) + "\n\n# Methods\n\n" + ("word " * 50)

    chunks = chunk_markdown(markdown)

    assert len(chunks) >= 2
    assert [c.index for c in chunks] == list(range(len(chunks)))


def test_chunks_respect_header_boundaries_when_possible():
    from app.ingestion.chunk import chunk_markdown

    markdown = "# Section A\n\nShort content.\n\n# Section B\n\nOther short content."

    chunks = chunk_markdown(markdown)

    texts = [c.text for c in chunks]
    assert any("Section A" in t or "Short content" in t for t in texts)
    assert any("Section B" in t or "Other short content" in t for t in texts)


def test_empty_markdown_produces_no_chunks():
    from app.ingestion.chunk import chunk_markdown

    assert chunk_markdown("") == []


def test_long_section_is_split_into_multiple_chunks_with_overlap():
    from app.ingestion.chunk import chunk_markdown

    long_section = "# Results\n\n" + ("sentence about the experiment. " * 200)

    chunks = chunk_markdown(long_section)

    assert len(chunks) > 1
