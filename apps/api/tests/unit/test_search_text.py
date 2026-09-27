"""Tests for app.search.text (specs/010-cross-project-search, T002):
readable text, word matches, and snippets with highlight offsets."""

import pytest

from app.search.text import ELLIPSIS, SNIPPET_WIDTH, find_matches, match_text, plain_text


def highlighted(match):
    return [match.snippet[s:e] for s, e in match.highlights]


# --- plain_text ---------------------------------------------------------------


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("**Routing** collapse", "Routing collapse"),
        ("__bold__ and *emphasis* and `code`", "bold and emphasis and code"),
        ("## 1. Introduction\n\nLarge models", "1. Introduction Large models"),
        ("> quoted line\n- item one\n* item two", "quoted line item one item two"),
        ("see [the paper](https://arxiv.org/abs/1706.03762)", "see the paper"),
        ("![figure 2](data:image/png;base64,AAAA) shows", "figure 2 shows"),
        ("  lots   of\n\n whitespace\t", "lots of whitespace"),
        ("snake_case_name and 2 * 3 * 4", "snake_case_name and 2 * 3 * 4"),  # not emphasis
        ("Transition Function _f_ ( _·_ ) with", "Transition Function f ( · ) with"),
        ("an _italic_ word, and __init__ stays", "an italic word, and init stays"),
        ("my_var_name and _private", "my_var_name and _private"),
        ("Q&amp;A", "Q&A"),
        # Markdown tables, as extracted from PDFs.
        ("|Bits|PPL|\n|---|---|\n|1.58|12.3|", "Bits PPL 1.58 12.3"),
        ("|---|:---:|--:| ||0.125|64.96|51.14|", "0.125 64.96 51.14"),
        ("a | b", "a b"),
        # Inline HTML left in by PDF-to-markdown conversion.
        ("Accurate Ternary <u>Quantization</u> for LLMs", "Accurate Ternary Quantization for LLMs"),
        ("44.74<br>56.59 and x<sup>2</sup>", "44.74 56.59 and x 2"),
        ("keep a < b and c > d", "keep a < b and c > d"),
        ("the threshold \ufffd \u0394 and \ufffdweights", "the threshold \u0394 and weights"),
        ("", ""),
        (None, ""),
    ],
)
def test_plain_text_removes_markdown(raw, expected):
    assert plain_text(raw) == expected


def test_plain_text_removes_html_tags_and_keeps_block_breaks():
    raw = (
        "<h2>Overview</h2><p>Ternary <strong>quantization</strong>"
        '<span class="citation" data-citation="1">[1]</span></p><p>Next</p>'
    )
    assert plain_text(raw, html_input=True) == "Overview Ternary quantization[1] Next"


# --- find_matches ---------------------------------------------------------------


def test_matching_is_case_insensitive_and_non_overlapping():
    assert find_matches("Routing, ROUTING and routing", "routing") == [(0, 7), (9, 16), (21, 28)]
    assert find_matches("aaaa", "aa") == [(0, 2), (2, 4)]


def test_query_whitespace_matches_any_whitespace():
    assert find_matches("routing   collapse", "routing collapse") == [(0, 18)]
    assert find_matches("routing collapse", "  routing\tcollapse ") == [(0, 16)]


def test_regex_characters_in_the_query_are_literal():
    assert find_matches("costs (approx.) $3.50", "(approx.)") == [(6, 15)]
    assert find_matches("a+b", "a.b") == []


def test_offsets_stay_correct_after_characters_whose_case_changes_length():
    text = "İstanbul — Ternary quantization"
    [(start, end)] = find_matches(text, "ternary")
    assert text[start:end] == "Ternary"


def test_a_blank_query_matches_nothing():
    assert find_matches("anything", "   ") == []


# --- match_text -----------------------------------------------------------------


def test_a_short_text_is_its_own_snippet():
    match = match_text("Attention Is All You Need", "all you")
    assert match.snippet == "Attention Is All You Need"
    assert highlighted(match) == ["All You"]
    assert match.match_count == 1


def test_a_match_spanning_markdown_is_found_and_highlighted_in_readable_text():
    match = match_text("The **routing** collapse problem", "routing collapse")
    assert match.snippet == "The routing collapse problem"
    assert highlighted(match) == ["routing collapse"]


def test_markup_is_never_matched():
    assert match_text('<p>Plain <span class="x">words</span></p>', "span", html_input=True) is None
    assert match_text('<p>Plain <span class="x">words</span></p>', "class", html_input=True) is None
    assert match_text("**bold** text", "**") is None


LONG = (
    "Mixture-of-Experts models use a learned router to send tokens to a sparse subset of "
    "expert subnetworks per layer. Without balancing mechanisms, routing can concentrate on "
    "a few experts, leaving others undertrained. Auxiliary load-balancing losses, routing "
    "constraints, and expert capacity limits help manage this trade-off, although improper "
    "tuning can hurt quality. Capacity limits also require a policy for overflow tokens."
)


def test_a_long_text_gets_a_trimmed_window_around_the_first_match():
    match = match_text(LONG, "load-balancing")
    assert match.snippet.startswith(ELLIPSIS) and match.snippet.endswith(ELLIPSIS)
    assert len(match.snippet) <= SNIPPET_WIDTH + 2 * 20 + 2  # width + word-boundary slack
    assert "load-balancing" in highlighted(match)
    # Cut at word boundaries: no partial word right after the ellipsis.
    assert match.snippet[1] != " " and match.snippet[len(ELLIPSIS)].isalnum()
    body = match.snippet.strip(ELLIPSIS)
    assert body.split()[0] in LONG.split() and body.split()[-1] in LONG.split()


def test_every_highlight_points_at_matching_text_and_counts_all_matches():
    match = match_text(LONG, "routing")
    assert match.match_count == 2
    assert highlighted(match) and all(h.lower() == "routing" for h in highlighted(match))


def test_matches_outside_the_window_are_counted_but_not_highlighted():
    text = "alpha " + "filler " * 60 + "alpha"
    match = match_text(text, "alpha")
    assert match.match_count == 2
    assert highlighted(match) == ["alpha"]


@pytest.mark.parametrize("query", ["Mixture", "overflow tokens."])
def test_matches_at_the_very_start_and_end(query):
    match = match_text(LONG, query)
    assert highlighted(match) == [query]
    if query == "Mixture":
        assert not match.snippet.startswith(ELLIPSIS)
    else:
        assert not match.snippet.endswith(ELLIPSIS)


@pytest.mark.parametrize(
    "raw, query, expected",
    [
        ("Über die Quantisierung", "über", "Über"),
        ("naïve baseline", "NAÏVE", "naïve"),
        ("三元量化模型", "量化", "量化"),
    ],
)
def test_non_ascii_text(raw, query, expected):
    assert highlighted(match_text(raw, query)) == [expected]


def test_no_match_is_none():
    assert match_text(LONG, "diffusion") is None
    assert match_text("", "anything") is None


@pytest.mark.parametrize("before", range(1, 8))
@pytest.mark.parametrize("after", range(1, 8))
def test_the_window_never_cuts_a_word_on_either_side(before, after):
    # 80 distinct 6-letter tokens around the match. Varying the lengths of
    # the words right next to it moves the raw window edges to every
    # position inside a word, on each side.
    tokens = [f"tok{i:03d}" for i in range(80)]
    tokens[39] = "b" * before
    tokens[40] = "TARGET"
    tokens[41] = "a" * after
    text = " ".join(tokens)
    match = match_text(text, "target")
    body = match.snippet.removeprefix(ELLIPSIS).removesuffix(ELLIPSIS)
    whole_words = set(text.split())
    assert all(word in whole_words for word in body.split()), body
