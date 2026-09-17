from app.articles.markdown import (
    content_to_sections,
    html_to_plain_text,
    insert_after_passage,
    sections_to_content,
)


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
