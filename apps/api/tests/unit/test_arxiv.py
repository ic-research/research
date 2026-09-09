from app.ingestion.arxiv import parse_arxiv_id


def test_parse_arxiv_id_from_abs_url():
    assert parse_arxiv_id("https://arxiv.org/abs/1706.03762") == "1706.03762"


def test_parse_arxiv_id_from_pdf_url_with_suffix():
    assert parse_arxiv_id("https://arxiv.org/pdf/1706.03762.pdf") == "1706.03762"


def test_parse_arxiv_id_from_versioned_abs_url():
    assert parse_arxiv_id("https://arxiv.org/abs/1706.03762v7") == "1706.03762v7"


def test_parse_arxiv_id_from_bare_id_and_prefix():
    assert parse_arxiv_id("1706.03762") == "1706.03762"
    assert parse_arxiv_id("arxiv:1706.03762") == "1706.03762"


def test_parse_arxiv_id_from_old_style_id():
    assert parse_arxiv_id("https://arxiv.org/abs/hep-th/9901001") == "hep-th/9901001"


def test_parse_arxiv_id_rejects_non_arxiv_hosts():
    assert parse_arxiv_id("https://example.com/abs/1706.03762") is None
    assert parse_arxiv_id("https://example.com/paper.pdf") is None


def test_parse_arxiv_id_rejects_empty_and_noise():
    assert parse_arxiv_id("") is None
    assert parse_arxiv_id("not a paper") is None
