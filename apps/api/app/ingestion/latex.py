"""Readable text from the TeX in arXiv titles (specs/009-arxiv-doi-import
follow-up). arXiv's API returns titles as written, e.g.
"decays $τ^-\\to Λπ^-$ at Belle II", which the app showed raw.

A small, conservative converter for titles, not a TeX engine. Math becomes
Unicode where there's a clear equivalent: Greek letters, arrows,
superscripts and subscripts, accents. Ordinary text keeps its words, with
accents, escapes, quotes and dashes resolved. Anything it doesn't know is
left readable rather than guessed at. A title with no TeX comes back
unchanged.
"""

from __future__ import annotations

import re
import unicodedata

_GREEK = {
    "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε",
    "varepsilon": "ε", "zeta": "ζ", "eta": "η", "theta": "θ", "vartheta": "ϑ",
    "iota": "ι", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ",
    "pi": "π", "varpi": "ϖ", "rho": "ρ", "varrho": "ϱ", "sigma": "σ",
    "varsigma": "ς", "tau": "τ", "upsilon": "υ", "phi": "φ", "varphi": "φ",
    "chi": "χ", "psi": "ψ", "omega": "ω",
    "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ",
    "Pi": "Π", "Sigma": "Σ", "Upsilon": "Υ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
}  # fmt: skip

# Relations and arrows get spaces around them, as TeX renders them.
_SPACED = {
    "to": "→", "rightarrow": "→", "leftarrow": "←", "leftrightarrow": "↔",
    "Rightarrow": "⇒", "Leftarrow": "⇐", "Leftrightarrow": "⇔", "mapsto": "↦",
    "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "neq": "≠", "ne": "≠",
    "approx": "≈", "sim": "∼", "simeq": "≃", "equiv": "≡", "propto": "∝",
    "in": "∈", "notin": "∉", "subset": "⊂", "subseteq": "⊆",
}  # fmt: skip
_SYMBOLS = {
    "times": "×", "cdot": "·", "pm": "±", "mp": "∓", "infty": "∞", "partial": "∂",
    "nabla": "∇", "ell": "ℓ", "hbar": "ℏ", "degree": "°", "circ": "∘",
    "sqrt": "√", "sum": "∑", "prod": "∏", "int": "∫", "cdots": "⋯", "ldots": "…",
    "dots": "…", "star": "⋆", "dagger": "†", "prime": "′",
}  # fmt: skip
# Operator names TeX sets upright, written out as words.
_WORDS = {"log", "ln", "exp", "sin", "cos", "tan", "max", "min", "arg", "det", "lim", "sup", "inf"}
# Commands whose argument is just text in another font.
_FONT = "|".join(
    [
        "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathbb", "mathfrak",
        "mathscr", "boldsymbol", "text", "textrm", "textbf", "textit", "textsf", "texttt",
        "emph", "operatorname", "rm", "bf", "it",
    ]
)  # fmt: skip

# Unicode has superscript forms for these characters, and subscript forms for
# fewer. Written as adjacent pairs ("0⁰1¹…") so the two sides can't drift
# apart: a first version zipped two separate strings, and one stray letter
# shifted every mapping after it.
_SUPERSCRIPT_PAIRS = (
    "0⁰1¹2²3³4⁴5⁵6⁶7⁷8⁸9⁹+⁺-⁻=⁼(⁽)⁾"
    "aᵃbᵇcᶜdᵈeᵉfᶠgᵍhʰiⁱjʲkᵏlˡmᵐnⁿoᵒpᵖrʳsˢtᵗuᵘvᵛwʷxˣyʸzᶻ"
    "AᴬBᴮDᴰEᴱGᴳHᴴIᴵJᴶKᴷLᴸMᴹNᴺOᴼPᴾRᴿTᵀUᵁVⱽWᵂ"
)
_SUBSCRIPT_PAIRS = (
    "0₀1₁2₂3₃4₄5₅6₆7₇8₈9₉+₊-₋=₌(₍)₎"
    "aₐeₑhₕiᵢjⱼkₖlₗmₘnₙoₒpₚrᵣsₛtₜuᵤvᵥxₓ"
)
_SUPERSCRIPT = dict(zip(_SUPERSCRIPT_PAIRS[0::2], _SUPERSCRIPT_PAIRS[1::2], strict=True))
_SUBSCRIPT = dict(zip(_SUBSCRIPT_PAIRS[0::2], _SUBSCRIPT_PAIRS[1::2], strict=True))

# Combining marks for math accents and text accents.
_MATH_ACCENTS = {
    "bar": "\u0304", "overline": "\u0304", "hat": "\u0302", "widehat": "\u0302",
    "tilde": "\u0303", "widetilde": "\u0303", "vec": "\u20d7", "dot": "\u0307",
    "ddot": "\u0308",
}  # fmt: skip
_TEXT_ACCENTS = {
    '"': "\u0308", "'": "\u0301", "`": "\u0300", "^": "\u0302", "~": "\u0303",
    "=": "\u0304", ".": "\u0307", "c": "\u0327", "u": "\u0306", "v": "\u030c",
    "H": "\u030b",
}  # fmt: skip

_MATH = re.compile(r"(?<!\\)\$(.+?)(?<!\\)\$|\\\((.+?)\\\)")
_COMMAND = re.compile(r"\\([A-Za-z]+)")


def _scripted(content: str, table: dict[str, str], marker: str) -> str:
    content = content.strip()
    if content and all(ch in table for ch in content):
        return "".join(table[ch] for ch in content)
    return f"{marker}{content}"  # no Unicode form: keep it readable


def _math_to_text(math: str) -> str:
    text = math
    # Font commands: their argument is the text.
    text = re.sub(rf"\\(?:{_FONT})\s*\{{([^{{}}]*)\}}", r"\1", text)

    # Accents over one symbol: \bar{X}, \bar X, \bar\Lambda (Greek first).
    def greek(match: re.Match) -> str:
        name = match.group(1)
        return _GREEK.get(name, match.group(0))

    text = re.sub(r"\\([A-Za-z]+)(?![A-Za-z])", greek, text)

    def accent(match: re.Match) -> str:
        body = (match.group(2) if match.group(2) is not None else match.group(3)) or ""
        body = body.strip()
        if not body:
            return ""
        return body[0] + _MATH_ACCENTS[match.group(1)] + body[1:]

    accents = "|".join(_MATH_ACCENTS)
    text = re.sub(rf"\\({accents})\s*(?:\{{([^{{}}]*)\}}|(\S))", accent, text)

    # Superscripts and subscripts.
    text = re.sub(r"\^\{([^{}]*)\}", lambda m: _scripted(m.group(1), _SUPERSCRIPT, "^"), text)
    text = re.sub(
        r"\^(\\?[^\s{}\\]|\\[A-Za-z]+)", lambda m: _scripted(m.group(1), _SUPERSCRIPT, "^"), text
    )
    text = re.sub(r"_\{([^{}]*)\}", lambda m: _scripted(m.group(1), _SUBSCRIPT, "_"), text)
    text = re.sub(r"_([^\s{}\\])", lambda m: _scripted(m.group(1), _SUBSCRIPT, "_"), text)

    def command(match: re.Match) -> str:
        name = match.group(1)
        if name in _SPACED:
            return f" {_SPACED[name]} "
        if name in _SYMBOLS:
            return _SYMBOLS[name]
        if name in _WORDS:
            return f" {name} "
        return name  # unknown: keep its name, drop the backslash

    text = _COMMAND.sub(command, text)
    text = re.sub(r"\\[,;:! ]|\\quad|\\qquad|~", " ", text)  # TeX spacing
    text = text.replace("\\{", "{").replace("\\}", "}").replace("{", "").replace("}", "")
    return text


def _text_accents(text: str) -> str:
    # {\"o}, \"{o}, \"o  ->  o + combining mark; NFC composes it later.
    accent_chars = re.escape("".join(k for k in _TEXT_ACCENTS if len(k) == 1 and not k.isalpha()))

    def mark(match: re.Match) -> str:
        return match.group(2) + _TEXT_ACCENTS[match.group(1)]

    text = re.sub(rf"\{{\\([{accent_chars}])\s*\{{?([A-Za-z])\}}?\}}", mark, text)
    text = re.sub(rf"\\([{accent_chars}])\s*\{{([A-Za-z])\}}", mark, text)
    text = re.sub(rf"\\([{accent_chars}])([A-Za-z])", mark, text)
    # Letter accents need braces or a space: \c{c}, \v{s}, \u{a}, \H{o}.
    text = re.sub(r"\\([cuvH])\s*\{([A-Za-z])\}", mark, text)
    return text


def latex_title_to_text(title: str) -> str:
    """`title` with its TeX made readable. Titles without TeX are unchanged."""
    if not title or not any(ch in title for ch in "\\$^_{}~`"):
        return title
    text = title.replace("\\$", "\x00")  # an escaped dollar isn't math

    text = _MATH.sub(
        lambda m: _math_to_text(m.group(1) if m.group(1) is not None else m.group(2)), text
    )

    text = _text_accents(text)
    text = re.sub(rf"\\(?:{_FONT})\s*\{{([^{{}}]*)\}}", r"\1", text)
    for escaped, plain in (("\\&", "&"), ("\\%", "%"), ("\\_", "_"), ("\\#", "#")):
        text = text.replace(escaped, plain)
    text = text.replace("---", "—").replace("--", "–").replace("``", "“").replace("''", "”")
    text = re.sub(r"(?<!\\)~", " ", text)  # a TeX non-breaking space
    text = _COMMAND.sub(lambda m: _GREEK.get(m.group(1), m.group(1)), text)
    text = text.replace("{", "").replace("}", "").replace("\x00", "$")
    text = unicodedata.normalize("NFC", text)
    return " ".join(text.split())
