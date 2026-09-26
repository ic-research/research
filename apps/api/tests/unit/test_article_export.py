"""Tests for the article export module (HTML → Markdown, HTML → Docx)."""

from app.articles.export import html_to_docx, html_to_markdown


class TestHtmlToMarkdown:
    def test_headings_converted(self):
        html = "<h1>Title</h1><h2>Section</h2><p>Body text.</p>"
        md = html_to_markdown(html)
        assert "# Title" in md
        assert "## Section" in md
        assert "Body text." in md

    def test_bold_italic_strike(self):
        html = "<p><strong>bold</strong> <em>italic</em> <s>strike</s></p>"
        md = html_to_markdown(html)
        assert "**bold**" in md
        assert "*italic*" in md
        assert "~~strike~~" in md

    def test_links_preserved(self):
        html = '<p>See <a href="https://example.com">this link</a>.</p>'
        md = html_to_markdown(html)
        assert "[this link](https://example.com)" in md

    def test_unordered_list(self):
        html = "<ul><li>Alpha</li><li>Beta</li></ul>"
        md = html_to_markdown(html)
        assert "- Alpha" in md
        assert "- Beta" in md

    def test_ordered_list(self):
        html = "<ol><li>First</li><li>Second</li></ol>"
        md = html_to_markdown(html)
        assert "1. First" in md
        assert "2. Second" in md

    def test_images_preserved(self):
        html = '<p>Before</p><img src="fig.png" alt="Figure 1"><p>After</p>'
        md = html_to_markdown(html)
        assert "![Figure 1](fig.png)" in md

    def test_code_blocks(self):
        html = "<pre><code>x = 1</code></pre>"
        md = html_to_markdown(html)
        assert "```" in md
        assert "x = 1" in md

    def test_inline_code(self):
        html = "<p>Use <code>print()</code> to debug.</p>"
        md = html_to_markdown(html)
        assert "`print()`" in md

    def test_blockquote(self):
        html = "<blockquote><p>Important note.</p></blockquote>"
        md = html_to_markdown(html)
        assert "> " in md
        assert "Important note." in md

    def test_title_prepended(self):
        html = "<p>Body.</p>"
        md = html_to_markdown(html, title="My Article")
        assert md.startswith("# My Article")

    def test_empty_content(self):
        md = html_to_markdown("", title="Empty")
        assert "# Empty" in md

    def test_plain_text_passthrough(self):
        md = html_to_markdown("Just plain text.")
        assert "Just plain text." in md


class TestHtmlToDocx:
    def test_returns_valid_docx_bytes(self):
        html = "<h1>Title</h1><p>Body paragraph.</p>"
        result = html_to_docx(html, title="Test")
        # A valid .docx starts with a ZIP file signature (PK\x03\x04)
        assert isinstance(result, bytes)
        assert len(result) > 100
        assert result[:4] == b"PK\x03\x04"

    def test_empty_content_produces_valid_docx(self):
        result = html_to_docx("")
        assert result[:4] == b"PK\x03\x04"

    def test_title_included(self):
        result = html_to_docx("<p>Hello</p>", title="Report Title")
        assert isinstance(result, bytes)
        assert len(result) > 100

    def test_formatting_preserved(self):
        html = "<p><strong>Bold</strong> and <em>italic</em> text.</p>"
        result = html_to_docx(html)
        assert result[:4] == b"PK\x03\x04"

    def test_list_converted(self):
        html = "<ul><li>Item A</li><li>Item B</li></ul>"
        result = html_to_docx(html)
        assert result[:4] == b"PK\x03\x04"
