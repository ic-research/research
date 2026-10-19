"""Grouping adjacent citations (specs/012-merged-citations, T002). The golden
cases are shared with the editor's TypeScript twin
(apps/web/tests/e2e/citation-groups.spec.ts), so both read groups the same."""

import json
from pathlib import Path

import pytest

from app.articles.citation_style import citation_label, group_citations

GOLDEN = json.loads((Path(__file__).parents[1] / "fixtures" / "citation_groups.json").read_text())[
    "cases"
]


@pytest.mark.parametrize("case", GOLDEN, ids=[case["name"] for case in GOLDEN])
def test_golden_case(case):
    segments = group_citations(case["markers"], case["style"], case["names"], case["order"])
    assert segments == case["segments"]
    assert "".join(segment["text"] for segment in segments) == case["reads"]


def test_there_are_enough_golden_cases_to_mean_something():
    assert len(GOLDEN) >= 15
    assert {case["style"] for case in GOLDEN} == {"numbered", "author_year"}


@pytest.mark.parametrize("style", ["numbered", "author_year"])
def test_a_lone_marker_reads_exactly_as_spec_011_labels_it(style):
    names = {"v": "Vaswani et al., 2017"}
    for document_id in ("v", "gone"):
        marker = {"number": 3, "document_id": document_id, "page": 7}
        [segment] = group_citations([marker], style, names, {"v": 0})
        assert segment == {
            "text": citation_label(style, names, 3, document_id, 7),
            "target": marker,
        }


def test_every_target_is_one_of_the_run_and_each_shown_citation_once():
    markers = [
        {"number": 2, "document_id": "v", "page": 9},
        {"number": 1, "document_id": "n", "page": 2},
        {"number": 2, "document_id": "v", "page": 9},
        {"number": 3, "document_id": "v", "page": 3},
    ]
    for style in ("numbered", "author_year"):
        segments = group_citations(
            markers, style, {"v": "V, 2017", "n": "N, 2019"}, {"n": 0, "v": 1}
        )
        targets = [s["target"] for s in segments if s["target"] is not None]
        assert all(target in markers for target in targets)
        assert len({json.dumps(t, sort_keys=True) for t in targets}) == len(targets)
        # Shown text and targets go together: no text without a target.
        assert all((s["text"] == "") == (s["target"] is None) for s in segments)
