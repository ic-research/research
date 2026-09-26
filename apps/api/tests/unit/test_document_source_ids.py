"""Tests for the stored arXiv id form and migration 0013's backfill
(specs/009-arxiv-doi-import, T010). The backfill must read back exactly
the id a new import of the same paper would store, or old imports would
never be recognized as duplicates."""

import importlib.util
from pathlib import Path

import pytest

from app.ingestion.arxiv import parse_arxiv_id, unversioned

_MIGRATION = Path(__file__).parents[2] / "alembic" / "versions" / "0013_document_source_ids.py"
_spec = importlib.util.spec_from_file_location("migration_0013", _MIGRATION)
migration = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(migration)


@pytest.mark.parametrize(
    "arxiv_id, expected",
    [
        ("1706.03762", "1706.03762"),
        ("1706.03762v5", "1706.03762"),
        ("2401.12345v12", "2401.12345"),
        ("hep-th/9901001v2", "hep-th/9901001"),
        ("math.GT/0309136", "math.GT/0309136"),
    ],
)
def test_unversioned(arxiv_id, expected):
    assert unversioned(arxiv_id) == expected


@pytest.mark.parametrize(
    "pasted",
    [
        "https://arxiv.org/abs/1706.03762",
        "https://arxiv.org/abs/1706.03762v5",
        "https://arxiv.org/pdf/2401.12345v2.pdf",
        "hep-th/9901001",
        "arXiv:hep-th/9901001v1",
        "math.GT/0309136",
        "cond-mat/0102536v3",
    ],
)
def test_the_backfill_reads_back_what_a_new_import_would_store(pasted):
    arxiv_id = parse_arxiv_id(pasted)
    # How ingest_upload has always named an arXiv import's file.
    saved_as = f"{arxiv_id.replace('/', '_')}.pdf"
    assert migration.arxiv_id_from_filename(saved_as) == unversioned(arxiv_id)


@pytest.mark.parametrize(
    "filename",
    [
        "CAT-Q- Cost-efficient and Accurate Ternary Quantization for LLMs.pdf",
        "paper.pdf",
        "1706.03762.docx",
        "1706.03762",
        "draft-1706.03762.pdf",
        "1706.03762 (1).pdf",  # a browser's duplicate-download name
        "hep-th_990100.pdf",  # six digits: not an old-style id
        "",
    ],
)
def test_ordinary_uploads_are_left_alone(filename):
    assert migration.arxiv_id_from_filename(filename) is None
