from app.articles.markdown import (
    content_to_sections,
    html_to_plain_text,
    insert_after_passage,
    sections_to_content,
    sections_to_html,
)


def test_insert_after_passage_tolerates_whitespace_drift_between_blocks():
    # Formatting whitespace between tags in stored HTML (e.g. a newline from
    # pretty-printing) flattens to a double newline, while the frontend
    # captures the same selection across two blocks as a single "\n" via
    # ProseMirror's textBetween — this used to make an otherwise-valid
    # passage fail to match and surface as "the article changed" (see the
    # accept-proposal 409 this regression-tests against).
    html = "<p>Line one.</p>\n<p>Line two.</p>"
    next_content = insert_after_passage(html, "Line one.\nLine two.", " Extra.")
    assert next_content == "<p>Line one.</p>\n<p>Line two. Extra.</p>"


def test_sections_round_trip_through_markdown():
    sections = [
        {"heading": "Overview", "content": "Attention focuses on tokens."},
        {"heading": "Body", "content": "More detail."},
    ]
    content = sections_to_content(sections)
    assert content.startswith("## Overview")
    parsed = content_to_sections(content)
    assert parsed[0]["heading"] == "Overview"
    assert "Attention focuses on tokens." in parsed[0]["content"]
    assert parsed[1]["heading"] == "Body"


def test_html_headings_become_sections():
    html = "<h2>Overview</h2><p>Attention focuses on tokens.</p><h2>Body</h2><p>More detail.</p>"
    parsed = content_to_sections(html)
    assert parsed[0]["heading"] == "Overview"
    assert "Attention focuses on tokens." in parsed[0]["content"]
    assert parsed[1]["heading"] == "Body"
    assert "More detail." in parsed[1]["content"]


def test_html_to_plain_text_strips_markup_and_images():
    html = '<h1>Title</h1><p>Hello <strong>world</strong>.</p><img src="data:image/png;base64,abc" alt="" />'
    assert html_to_plain_text(html) == "Title\nHello world."


def test_insert_after_passage_in_html_keeps_surrounding_markup():
    html = "<p>Original intro.</p>"
    next_content = insert_after_passage(html, "Original intro.", " Extra.")
    assert next_content == "<p>Original intro. Extra.</p>"


def test_sections_to_html_produces_real_html_not_markdown():
    # generate_article stores this directly (specs/007-citations-references
    # needs a real <sup> tag to survive, which markdown-ish text would
    # HTML-escape on the client's next load) — must round-trip through
    # content_to_sections like any other HTML content.
    sections = [
        {"heading": "Overview", "content": "Attention focuses on tokens.\n\nA second paragraph."},
        {"heading": "Body", "content": "More detail."},
    ]
    html = sections_to_html(sections)
    assert html == (
        "<h2>Overview</h2><p>Attention focuses on tokens.</p><p>A second paragraph.</p>"
        "<h2>Body</h2><p>More detail.</p>"
    )
    parsed = content_to_sections(html)
    assert parsed[0]["heading"] == "Overview"
    assert "Attention focuses on tokens." in parsed[0]["content"]
    assert parsed[1]["heading"] == "Body"


def test_sections_to_html_escapes_special_characters():
    sections = [{"heading": "A < B", "content": "Uses the <script> tag & such."}]
    html = sections_to_html(sections)
    assert "<script>" not in html
    assert "&lt;script&gt;" in html
    assert "A &lt; B" in html
