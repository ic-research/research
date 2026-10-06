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


# Migration 0014: subject classes dropped from ids stored before the
# parser dropped them (spec 009 follow-up).

_MIGRATION_14 = _MIGRATION.with_name("0014_arxiv_ids_without_subject_class.py")
_spec14 = importlib.util.spec_from_file_location("migration_0014", _MIGRATION_14)
migration_14 = importlib.util.module_from_spec(_spec14)
_spec14.loader.exec_module(migration_14)


@pytest.mark.parametrize(
    "stored, pasted_again",
    [
        ("math.GT/0309136", "math.GT/0309136"),
        ("math.GT/0309136", "https://arxiv.org/abs/math/0309136v2"),
        ("cond-mat.mes-hall/0101001", "cond-mat.mes-hall/0101001v1"),
    ],
)
def test_a_stored_subject_class_matches_a_new_import(stored, pasted_again):
    assert migration_14.without_subject_class(stored) == unversioned(parse_arxiv_id(pasted_again))


def test_0013s_backfill_of_a_subject_class_filename_is_fixed():
    stored = migration.arxiv_id_from_filename("math.GT_0309136v2.pdf")
    assert stored == "math.GT/0309136"
    assert migration_14.without_subject_class(stored) == "math/0309136"


@pytest.mark.parametrize("stored", ["1706.03762", "hep-th/9901001", "math/0309136", None])
def test_ids_without_a_subject_class_are_left_alone(stored):
    assert migration_14.without_subject_class(stored) == stored


@pytest.mark.parametrize(
    "doi, expected",
    [
        ("10.48550/arxiv.math.gt/0309136", "10.48550/arxiv.math/0309136"),
        ("10.48550/arxiv.1706.03762", "10.48550/arxiv.1706.03762"),
        ("10.48550/arxiv.hep-th/9901001", "10.48550/arxiv.hep-th/9901001"),
        ("10.1038/s41586-021-03819-2", "10.1038/s41586-021-03819-2"),
        (None, None),
    ],
)
def test_arxiv_dois_lose_the_subject_class_too(doi, expected):
    assert migration_14.doi_without_subject_class(doi) == expected
