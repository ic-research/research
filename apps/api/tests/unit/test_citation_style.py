"""Tests for citation formatting in both styles
(specs/011-author-year-citations, T006; rules in plan.md decision 4)."""

import uuid

import pytest

from app.articles.citation_style import (
    REMOVED_TEXT,
    Paper,
    citation_display,
    entry_text,
)


def person(family, given=None):
    return {"family": family, "given": given} if given else {"family": family}


VASWANI = Paper(
    id="vaswani",
    title="Attention Is All You Need",
    authors=[person("Vaswani", "Ashish"), person("Shazeer", "Noam"), person("Parmar", "Niki")],
    year=2017,
    arxiv_id="1706.03762",
)


def paper(id="p", title="A Paper", authors=None, year=2020, **kwargs):
    return Paper(id=id, title=title, authors=authors, year=year, **kwargs)


def cite(*papers_and_pages):
    """References citing each (paper, page) in order, numbered from 1."""
    return [
        {"number": n, "document_id": p.id, "page": page, "snippet": "", "source_excerpt_id": None}
        for n, (p, page) in enumerate(papers_and_pages, start=1)
    ]


def name_of(p, *others, cited=None):
    papers = [p, *others]
    refs = cite(*((c, 1) for c in (cited if cited is not None else papers)))
    return citation_display("author_year", refs, papers)["names"][p.id]


def author_year_texts(references, papers):
    return [entry_text(e) for e in citation_display("author_year", references, papers)["entries"]]


# In-text names --------------------------------------------------------------


@pytest.mark.parametrize(
    "authors, expected",
    [
        ([person("Smith", "Ann")], "Smith, 2020"),
        ([person("Smith", "Ann"), person("Jones", "Bo")], "Smith & Jones, 2020"),
        ([person("Smith"), person("Jones"), person("Lee")], "Smith et al., 2020"),
        ([{"name": "World Health Organization"}], "World Health Organization, 2020"),
        (
            [{"name": "Belle II Collaboration"}, person("Adachi", "I."), person("Ahmed")],
            "Belle II Collaboration et al., 2020",
        ),
        ([person("van Gool", "Sam")], "van Gool, 2020"),
    ],
)
def test_the_in_text_name_follows_the_author_count(authors, expected):
    assert name_of(paper(authors=authors)) == expected


def test_no_year_is_nd():
    assert name_of(paper(authors=[person("Smith")], year=None)) == "Smith, n.d."


@pytest.mark.parametrize("authors", [None, []])
def test_no_authors_cites_the_shortened_title_in_quotes(authors):
    assert name_of(VASWANI.__class__(id="a", title=VASWANI.title, authors=authors, year=2017)) == (
        '"Attention Is All…," 2017'
    )


@pytest.mark.parametrize(
    "title, expected",
    [
        ("Short Title", '"Short Title," n.d.'),
        ("Exactly Three Words", '"Exactly Three Words," n.d.'),
        ("Deep Learning: A Survey of Everything", '"Deep Learning: A…," n.d.'),
        ("One, two, three, four", '"One, two, three…," n.d.'),
        ("", '"Untitled," n.d.'),
    ],
)
def test_the_title_fallback_is_its_first_three_words(title, expected):
    assert name_of(paper(title=title, year=None)) == expected


def test_every_project_paper_has_a_name_even_if_not_cited():
    uncited = paper(id="u", authors=[person("Lee")], year=2019)
    display = citation_display("author_year", cite((VASWANI, 3)), [VASWANI, uncited])
    assert display["names"] == {"vaswani": "Vaswani et al., 2017", "u": "Lee, 2019"}


# Letters --------------------------------------------------------------------

SMITH = [person("Smith", "Ann"), person("Jones"), person("Lee")]


def test_cited_papers_that_would_read_the_same_get_letters_in_references_order():
    b = paper(id="b", title="Beta results", authors=SMITH)
    a = paper(id="a", title="Alpha results", authors=SMITH)
    display = citation_display("author_year", cite((b, 1), (a, 2)), [b, a])

    # References order is by title here (same author and year), so Alpha is "a".
    assert display["names"] == {"a": "Smith et al., 2020a", "b": "Smith et al., 2020b"}
    assert [entry_text(e) for e in display["entries"]] == [
        "Smith, A., Jones, & Lee. (2020a). Alpha results.",
        "Smith, A., Jones, & Lee. (2020b). Beta results.",
    ]


def test_different_in_text_names_need_no_letters():
    # Same first author and year, but they read differently in the text.
    many = paper(id="many", authors=SMITH)
    two = paper(id="two", authors=[person("Smith", "Ann"), person("Jones")])
    display = citation_display("author_year", cite((many, 1), (two, 1)), [many, two])
    assert display["names"] == {"many": "Smith et al., 2020", "two": "Smith & Jones, 2020"}


def test_only_cited_papers_take_part_in_letters():
    cited = paper(id="c", title="Cited", authors=SMITH)
    uncited = paper(id="u", title="Uncited", authors=SMITH)
    display = citation_display("author_year", cite((cited, 1)), [cited, uncited])
    assert display["names"] == {"c": "Smith et al., 2020", "u": "Smith et al., 2020"}


def test_undated_and_title_cited_papers_get_letters_too():
    a = paper(id="a", title="Notes", authors=[person("Ng")], year=None)
    b = paper(id="b", title="Other notes", authors=[person("Ng")], year=None)
    c = paper(id="c", title="Attention Is All You Need", year=None)
    d = paper(id="d", title="Attention Is All Else", year=None)
    names = citation_display("author_year", cite((a, 1), (b, 1), (c, 1), (d, 1)), [a, b, c, d])[
        "names"
    ]
    # APA's form for undated works: n.d.-a, n.d.-b.
    assert names["a"] == "Ng, n.d.-a" and names["b"] == "Ng, n.d.-b"
    assert {names["c"], names["d"]} == {
        '"Attention Is All…," n.d.-a',
        '"Attention Is All…," n.d.-b',
    }


def test_a_paper_cited_twice_is_one_paper_for_letters():
    display = citation_display("author_year", cite((VASWANI, 3), (VASWANI, 5)), [VASWANI])
    assert display["names"]["vaswani"] == "Vaswani et al., 2017"


# Reference entries ----------------------------------------------------------


@pytest.mark.parametrize(
    "authors, expected",
    [
        ([person("Vaswani", "Ashish")], "Vaswani, A."),
        ([person("Vaswani", "Ashish"), person("Shazeer", "Noam")], "Vaswani, A., & Shazeer, N."),
        (
            [person("Vaswani", "Ashish"), person("Gomez", "Aidan N."), person("Kaiser", "Lukasz")],
            "Vaswani, A., Gomez, A. N., & Kaiser, L.",
        ),
        ([person("Bourguignon", "Jean-Pierre")], "Bourguignon, J.-P."),
        ([person("King", "Martin Luther Jr.")], "King, M. L., Jr."),
        ([person("boyd", "danah")], "boyd, D."),
        ([person("Plato")], "Plato."),
        ([{"name": "World Health Organization"}], "World Health Organization."),
        ([person("van Gool", "Sam"), {"name": "LMCS Board"}], "van Gool, S., & LMCS Board."),
        ([person("Erdős", "Pál")], "Erdős, P."),
    ],
)
def test_reference_author_lists(authors, expected):
    [text] = author_year_texts(cite((paper(authors=authors), 1)), [paper(authors=authors)])
    assert text == f"{expected} (2020). A Paper."


def test_twenty_authors_are_all_listed():
    authors = [person(f"Author{n:02d}", "A") for n in range(1, 21)]
    [text] = author_year_texts(cite((paper(authors=authors), 1)), [paper(authors=authors)])
    assert text.startswith("Author01, A., Author02, A.,")
    assert ", & Author20, A. (2020)." in text
    assert "…" not in text


def test_twenty_one_or_more_list_the_first_nineteen_then_the_last():
    for count in (21, 375):
        authors = [person(f"Author{n:03d}", "A") for n in range(1, count + 1)]
        p = paper(authors=authors)
        [text] = author_year_texts(cite((p, 1)), [p])
        listed = text.split(" (2020)")[0]
        assert listed.count(", A.") == 20  # 19 + the last
        assert "Author019, A., … " in listed
        assert listed.endswith(f"Author{count:03d}, A.")
        assert "Author020" not in listed and "&" not in listed


def test_title_punctuation_and_a_paper_without_authors():
    question = paper(id="q", title="Is attention all you need?", authors=[person("Ng")])
    anonymous = paper(id="n", title="Attention Is All You Need", authors=None, year=None)
    texts = author_year_texts(cite((question, 1), (anonymous, 1)), [question, anonymous])
    # A paper with no authors is listed by its title, which takes their place.
    assert texts == [
        "Attention Is All You Need. (n.d.).",
        "Ng. (2020). Is attention all you need?",
    ]


@pytest.mark.parametrize(
    "ids, expected",
    [
        ({"doi": "10.1038/s41586-021-03819-2"}, "https://doi.org/10.1038/s41586-021-03819-2"),
        # A preprint fallback has both: the DOI wins, as APA prefers.
        (
            {"doi": "10.1103/physrevd.110.112003", "arxiv_id": "2407.05117"},
            "https://doi.org/10.1103/physrevd.110.112003",
        ),
        # arXiv's own DOI reads better as the arXiv id.
        ({"doi": "10.48550/arxiv.1706.03762", "arxiv_id": "1706.03762"}, "arXiv:1706.03762"),
        ({"arxiv_id": "hep-th/9901001"}, "arXiv:hep-th/9901001"),
    ],
)
def test_the_entry_ends_with_its_doi_or_arxiv_id(ids, expected):
    p = paper(authors=[person("Ng")], **ids)
    [entry] = citation_display("author_year", cite((p, 1)), [p])["entries"]
    assert entry["link"]["label"] == expected
    assert entry["link"]["url"] == (
        expected if expected.startswith("https") else f"https://arxiv.org/abs/{expected[6:]}"
    )
    assert entry_text(entry).endswith(f"(2020). A Paper. {expected}")


def test_an_uploaded_paper_has_no_link():
    p = paper(authors=[person("Ng")])
    [entry] = citation_display("author_year", cite((p, 1)), [p])["entries"]
    assert entry["link"] is None


# Author-year order ----------------------------------------------------------


def test_author_year_entries_are_alphabetical_by_first_author_then_year_then_title():
    papers = [
        paper(id="ziegler", authors=[person("Ziegler")], year=2001),
        paper(id="omer", authors=[person("Ömer")], year=2010),  # sorts as "Omer"
        paper(id="omar", authors=[person("Omar")], year=2010),
        paper(id="vg", authors=[person("van Gool")], year=2024),  # lower case: under V
        paper(id="vaswani", authors=[person("Vaswani")], year=2017),
        paper(id="who", authors=[{"name": "World Health Organization"}], year=2021),
        paper(id="untitled", title="Attention Is All You Need", authors=None),  # by title
        paper(id="ng-late", title="B", authors=[person("Ng")], year=2021),
        paper(id="ng-early", title="Z", authors=[person("Ng")], year=2019),
        paper(id="ng-nd", title="M", authors=[person("Ng")], year=None),  # n.d. first
        paper(id="ng-2019-a", title="A", authors=[person("Ng")], year=2019),
    ]
    display = citation_display("author_year", cite(*((p, 1) for p in papers)), papers)
    assert [e["document_id"] for e in display["entries"]] == [
        "untitled",
        "ng-nd",
        "ng-2019-a",
        "ng-early",
        "ng-late",
        "omar",
        "omer",
        "vg",
        "vaswani",
        "who",
        "ziegler",
    ]


def test_author_year_lists_each_cited_paper_once_and_removed_sources_last():
    removed_id = str(uuid.uuid4())
    uncited = paper(id="u", authors=[person("Aaron")])
    references = cite((VASWANI, 3), (VASWANI, 7)) + [
        {
            "number": 3,
            "document_id": uuid.UUID(removed_id),
            "page": 2,
            "snippet": "",
            "source_excerpt_id": None,
        }
    ]
    display = citation_display("author_year", references, [VASWANI, uncited])

    assert [e["key"] for e in display["entries"]] == ["vaswani", removed_id]
    assert display["entries"][1]["removed"] is True
    assert display["entries"][1]["text"] == REMOVED_TEXT
    # Removed papers have no name: the editor shows "(source removed, p. N)".
    assert removed_id not in display["names"]
    assert entry_text(display["entries"][0]) == (
        "Vaswani, A., Shazeer, N., & Parmar, N. (2017). Attention Is All You Need. arXiv:1706.03762"
    )


@pytest.mark.parametrize(
    "authors, year, missing",
    [
        ([person("Ng")], 2020, False),
        (None, 2020, True),
        ([], 2020, True),
        ([person("Ng")], None, True),
    ],
)
def test_entries_say_when_details_are_missing(authors, year, missing):
    p = paper(authors=authors, year=year)
    [entry] = citation_display("author_year", cite((p, 1)), [p])["entries"]
    assert entry["missing_details"] is missing


# Numbered -------------------------------------------------------------------


def test_numbered_entries_are_one_per_number_with_its_page():
    removed_id = str(uuid.uuid4())
    other = paper(id="other", title="Other", authors=[person("Ng")], year=2019)
    references = [
        {
            "number": 3,
            "document_id": removed_id,
            "page": 4,
            "snippet": "",
            "source_excerpt_id": None,
        },
        {
            "number": 1,
            "document_id": "vaswani",
            "page": 3,
            "snippet": "",
            "source_excerpt_id": None,
        },
        {
            "number": 2,
            "document_id": "vaswani",
            "page": 9,
            "snippet": "",
            "source_excerpt_id": None,
        },
        {"number": 4, "document_id": "other", "page": 1, "snippet": "", "source_excerpt_id": None},
    ]
    display = citation_display("numbered", references, [VASWANI, other])

    vaswani = (
        "Vaswani, A., Shazeer, N., & Parmar, N. (2017). Attention Is All You Need. arXiv:1706.03762"
    )
    assert [entry_text(e) for e in display["entries"]] == [
        f"[1] {vaswani} (p. 3)",
        f"[2] {vaswani} (p. 9)",
        f"[3] {REMOVED_TEXT} (p. 4)",
        "[4] Ng. (2019). Other. (p. 1)",
    ]
    assert [e["key"] for e in display["entries"]] == ["1", "2", "3", "4"]
    assert display["entries"][2]["removed"] is True


def test_numbered_entries_never_carry_letters():
    a = paper(id="a", title="Alpha", authors=SMITH)
    b = paper(id="b", title="Beta", authors=SMITH)
    display = citation_display("numbered", cite((a, 1), (b, 1)), [a, b])
    assert all("2020)" in e["text"] for e in display["entries"])


def test_no_citations_no_entries():
    for style in ("numbered", "author_year"):
        display = citation_display(style, [], [VASWANI])
        assert display["entries"] == []
        assert display["names"] == {"vaswani": "Vaswani et al., 2017"}
