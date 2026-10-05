"""Tests for app.ingestion.latex.latex_title_to_text: arXiv titles' TeX made
readable. The most important property is the last group: ordinary titles
come back exactly as they were."""

import pytest

from app.ingestion.latex import latex_title_to_text


@pytest.mark.parametrize(
    "raw, expected",
    [
        # The real title that showed this (arXiv 2407.05117).
        (
            r"Search for the baryon number and lepton number violating decays "
            r"$τ^-\to Λπ^-$ and $τ^-\to \barΛπ^-$ at Belle II",
            "Search for the baryon number and lepton number violating decays "
            "τ⁻ → Λπ⁻ and τ⁻ → Λ̄π⁻ at Belle II",
        ),
        (
            r"Measurement of $\Lambda_b^0 \to J/\psi p K^-$ decays",
            "Measurement of Λ_b⁰ → J/ψ p K⁻ decays",
        ),
        (r"$B^0_s$ mixing", "B⁰ₛ mixing"),
        (r"Splitting H$_2$O at $10^{-3}$ bar", "Splitting H₂O at 10⁻³ bar"),
        (r"An $\mathcal{O}(n \log n)$ algorithm", "An O(n log n) algorithm"),
        (r"$\alpha$-divergence and $\beta$-VAE", "α-divergence and β-VAE"),
        (r"Bounds for $\ell_1$ and $\ell_\infty$ norms", "Bounds for ℓ₁ and ℓ_∞ norms"),
        (r"The $\sqrt{s} = 13$ TeV run", "The √s = 13 TeV run"),
        (r"$x \leq y$ when $\epsilon \approx 0$", "x ≤ y when ε ≈ 0"),
        (r"Learning $\hat{f}$ from $\tilde x$", "Learning f̂ from x̃"),
        (r"\(\gamma\gamma \to \mu^+\mu^-\) scattering", "γγ → μ⁺μ⁻ scattering"),
    ],
)
def test_math_becomes_readable_unicode(raw, expected):
    assert latex_title_to_text(raw) == expected


@pytest.mark.parametrize(
    "raw, expected",
    [
        (r"Schr\"{o}dinger bridges", "Schrödinger bridges"),
        (r"Schr{\"o}dinger bridges", "Schrödinger bridges"),
        (r"Erd\H{o}s and Pal\'e", "Erdős and Palé"),
        (r"G\"odel, Escher, \c{C}elik", "Gödel, Escher, Çelik"),
        (
            r"{BERT}: Pre-training of Deep Bidirectional Transformers",
            "BERT: Pre-training of Deep Bidirectional Transformers",
        ),
        (r"Q\&A over 10\% of the data\_set", "Q&A over 10% of the data_set"),
        (r"A \$100 model", "A $100 model"),
        (r"``Attention'' --- revisited, pages 1--9", "“Attention” — revisited, pages 1–9"),
        (r"Nearly~optimal \textit{and} \emph{simple}", "Nearly optimal and simple"),
    ],
)
def test_text_tex_is_resolved(raw, expected):
    assert latex_title_to_text(raw) == expected


def test_what_it_cannot_map_stays_readable():
    # No Unicode superscript for "*" or a subscript for "Q": kept as written.
    assert latex_title_to_text(r"$f^*$ and $x_Q$") == "f^* and x_Q"
    # An unknown command keeps its name rather than vanishing.
    assert latex_title_to_text(r"The $\frobnicate$ operator") == "The frobnicate operator"


@pytest.mark.parametrize(
    "title",
    [
        "Attention Is All You Need",
        "CAT-Q: Cost-efficient and Accurate Ternary Quantization for LLMs",
        "Deciding Equations in the Time Warp Algebra",
        "GPT-4 Technical Report",
        "Über die Quantisierung (Teil 2)",
        "Mixture-of-Experts with 1.58-bit weights: 3x faster?",
        "",
    ],
)
def test_titles_without_tex_are_unchanged(title):
    assert latex_title_to_text(title) == title


def test_underscores_and_carets_outside_math_are_left_alone():
    assert (
        latex_title_to_text("Using pip_install and x^2 notation")
        == "Using pip_install and x^2 notation"
    )


def test_a_bar_over_a_greek_command():
    assert (
        latex_title_to_text(r"Production of $\bar\Lambda$ hyperons") == "Production of Λ̄ hyperons"
    )


def test_accented_letters_are_composed_not_combining():
    title = latex_title_to_text(r"Schr\"{o}dinger")
    assert "ö" in title and "̈" not in title  # one ö, not o + ¨


def test_every_superscript_and_subscript_maps_to_its_own_character():
    # NFKC folds ⁱ back to i, ₓ to x, ...: a misaligned table (as a first
    # version had, from one stray letter) fails here for every entry after it.
    import unicodedata

    from app.ingestion.latex import _SUBSCRIPT, _SUPERSCRIPT

    for table in (_SUPERSCRIPT, _SUBSCRIPT):
        # A raised or lowered "-" folds to the minus sign U+2212, not to "-".
        wrong = {
            base: mark
            for base, mark in table.items()
            if unicodedata.normalize("NFKC", mark) != {"-": "\u2212"}.get(base, base)
        }
        assert wrong == {}


def test_letters_later_in_the_alphabet():
    assert latex_title_to_text(r"$x^{n}$, $x^{t}$ and $a_{ij}$") == "xⁿ, xᵗ and aᵢⱼ"
