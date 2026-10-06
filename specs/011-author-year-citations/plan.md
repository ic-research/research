# Implementation Plan: Author-Year Citations

**Branch**: `011-author-year-citations` | **Date**: 2026-10-06 | **Spec**: [spec.md](./spec.md)

## Summary

Papers gain `authors` and `year`, filled at import from the same arXiv and CrossRef responses that already supply the title. Older imports get theirs by a one-time lookup when an article switches to author-year. Uploads get theirs from an "Edit details" form, which replaces Rename. Articles gain `citation_style`. All formatting (in-text names, `2020a`/`2020b`, reference entries, sorting) is done in one Python module and sent with the article. The editor only joins `(name, p. N)`, so the editor, the References panel and the exports can't disagree. Citations keep their stored HTML (`<span class="citation" …>[N]</span>`); author-year is applied at display time through a node view, so switching never rewrites the article.

## Technical Context

**Language/Version**: Python 3.12 FastAPI; TypeScript on Next.js 16 + React 19, TipTap 2
**Primary Dependencies**: None new. No citation library (citeproc-py / CSL): one style, a small fixed subset of APA 7 (see Complexity Tracking).
**Storage**: Alembic `0015`: `document.authors` (JSONB, nullable), `document.year` (integer, nullable), `article.citation_style` (string, not null, default `numbered`).
**Testing**: pytest for the name splitter, the formatter, metadata parsing (recorded arXiv Atom and CrossRef JSON), and contract tests through the API with `FakeAsyncSession`. Playwright (API mocked) for the switch, the panel, the details dialog and re-rendering.

## What the services return (checked 2026-10-06)

| | arXiv query API | CrossRef `/works/{doi}` |
|---|---|---|
| Authors | `<author><name>Aidan N. Gomez</name>`: one string per author, in order | `author: [{given, family, sequence}]`; organizations as `{name: "Belle II Collaboration"}`; can be hundreds (375 for 10.1103/PhysRevD.110.112003) |
| Year | `<published>2017-06-12…`: the first version's date, not the latest | `issued.date-parts[0][0]`: the earliest of print and online (AlphaFold: online 2021-07-15, print 2021-08-26 → 2021) |
| Batch | `id_list=1706.03762,hep-th/9901001` returns both in one request | One request per DOI |

arXiv's single-string names have to be split into family and given names (`app/ingestion/names.py`): the last word is the family name; lower-case particles before it join it (`van`, `von`, `de`, `der`, `den`, `del`, `della`, `di`, `da`, `dos`, `du`, `la`, `le`, `ten`, `ter`); a trailing `Jr.`/`Sr.`/`II`/`III` stays with the given names; a name containing `Collaboration`, `Consortium`, `Group`, `Team` or `Project` is an organization. A wrong split is fixable by hand (User Story 3).

## Design Decisions

1. **`authors` is `null` until known.** `null` means never looked up or entered; `[]` means looked up, none listed. A paper with an arXiv ID or DOI and `authors IS NULL` is eligible for the one-time lookup; an answered lookup always leaves a list (possibly empty), so it never repeats. An unreachable service leaves `null`, so the next switch to author-year retries. Each author is `{"family": str, "given": str}` or `{"name": str}`. No extra "looked up" column.
2. **New imports.** `fetch_arxiv_pdf` returns the title, authors and year together (an `ArxivDetails` record), parsed from the same Atom response. `DoiResolution` gains `authors` and `year` from the CrossRef message. `ImportedPaper` carries both into `store_and_enqueue`. A preprint fallback takes arXiv's details, as its title does (spec 009, FR-007).
3. **Older imports (FR-007)** are looked up when `PATCH /api/articles/{id}` sets `citation_style: author_year`, for every paper in that project with an ID and `authors IS NULL`. There's one batched arXiv request for all arXiv IDs, plus one CrossRef request per DOI-only paper, under a 15s deadline (`importer.within`). The PATCH returns once they finish, so the switch shows the right names at once. The real database has none of these papers today (CAT-Q is an upload), so the deadline only matters for other installs.
4. **One formatter: `app/articles/citation_style.py`.** It takes the article's style, its `references` and the project's papers. It returns `names` (`{document_id: "Vaswani et al., 2017"}` for every paper in the project) and `entries` (the References list, already in order and formatted). The article API sends both as `citation_display`. The editor builds `(names[doc], p. N)`, or `(source removed, p. N)` when the paper is gone. Exports use the same `entries`. Formatting rules:
   - In text: one author → `Family`; two → `A & B`; three or more → `A et al.`; an organization → its name; no authors → the title's first three words with `…` if cut (the spec's example), in quotes: `"Attention Is All…,"`; no year → `n.d.`.
   - Letters (`2020a`, `2020b`) are added when two *cited* papers share the same in-text name and year, assigned in References order. Disambiguating on the in-text name (not the full author list) is what tells the citations apart in the text. A paper not yet cited has no letter until it is, and the next save returns updated names.
   - Reference entry (APA 7, no journal names): `Family, G. G., Family, G., & Family, G. (Year). Title.`, plus ` arXiv:ID` or ` https://doi.org/DOI` when known. 1–20 authors are listed in full; 21+ as the first 19, `…`, then the last. Initials come from the given names (`Aidan N.` → `A. N.`, `Jean-Pierre` → `J.-P.`). The title is kept as stored, not re-cased.
   - Author-year order: first author's family name (or organization, or title), then year (`n.d.` first, as APA does), then title. Comparison is case- and accent-insensitive (NFKD, combining marks dropped, case-folded).
   - Numbered entries: one per number, `[N] <entry> p. N`. Removed papers: `Source removed from this project`, last in author-year order.
5. **Rendering in the editor without rewriting content.** The citation node gets a ProseMirror node view. A small plugin adds a node decoration to each citation carrying its label (`[N]` or `(name, p. N)`). The node view's `update(node, decorations)` sets its text from that label. When the style or `citation_display` changes, `ArticleView` dispatches a transaction with a meta flag that rebuilds the decorations. `renderHTML` is unchanged, so saved HTML, copy/paste and `sync_references` still see `[N]`. That keeps FR-002 (numbers survive a round trip) and FR-008 (no rewrite) by construction.
6. **The switch** is a "Citations: Numbered / Author-year" dropdown in `ArticleView`'s action row, beside Generate / Extend / Evaluate / Export. It's disabled while any of them runs (the existing `locked = busy !== null`). It PATCHes `citation_style` and applies the returned article.
7. **Edit details replaces Rename.** `PATCH /api/documents/{id}` accepts optional `title`, `authors` and `year`; only the fields sent change. The dialog (`DocumentDetailsDialog`) has the title, an Authors textarea (one per line, `Family, Given` for a person, no comma for an organization, so reordering is just editing lines and 375 authors still fit), and Year. `DocumentMenu`'s Rename opens it, and so does "Add details" on a References entry. After a save in Write, the article is refetched so `citation_display` updates. Validation: title as today; year 1000 to next year or empty; each line ≤ 300 characters; ≤ 2000 authors.
8. **Exports** take `citation_display`: `html_to_markdown` / `html_to_docx` replace each citation span's text with its label in author-year style (unchanged in numbered), and append `References` (a `##` heading / a Word Heading 2) with the entries when there are any. DOIs become links in both formats. Print: `ReferencesPanel` prints after the body. Its buttons are already hidden by the print stylesheet's `button` rule; T012 checks the panel isn't inside anything print hides.

## Constitution Check

- **II. Human Stays the Editor of Record**: style is presentation; details are always editable by hand, including correcting imported ones. Nothing rewrites the article.
- **III. Provider-Agnostic AI Layer**: no AI involved. Details come from metadata services or the researcher.
- **V. Local-First, Single-User Simplicity**: no new services; lookups go only to arXiv and CrossRef, which spec 009 already uses (FR-011).
- **VI. Test the Contract, Not the Model**: all formatting is deterministic Python, unit-tested against fixed cases; the editor only joins strings.
- **VII. Simplicity and YAGNI**: one style, no journal names, no CSL engine, no new tables, `null` instead of a status column, a textarea instead of an author-list editor.

## Project Structure

```
apps/api/
  alembic/versions/0015_citation_details.py     # document.authors/year, article.citation_style
  app/ingestion/names.py                        # split "Aidan N. Gomez" → family/given
  app/ingestion/arxiv.py                        # ArxivDetails from the Atom entry; batched lookup
  app/ingestion/doi.py                          # DoiResolution.authors/year from CrossRef
  app/ingestion/importer.py                     # ImportedPaper.authors/year; preprint uses arXiv's
  app/articles/citation_style.py                # names, letters, entries, ordering (FR-004, FR-009)
  app/articles/export.py                        # labels + References section (FR-010)
  app/api/articles.py                           # citation_style PATCH, citation_display, lookup on switch
  app/api/documents.py                          # details PATCH; store authors/year at import
apps/web/
  lib/api.ts                                    # types, patchDocumentDetails, citation_style
  components/article/citationNode.ts            # node view + label decorations
  components/article/ArticleView.tsx            # style dropdown; labels into the editor
  components/article/ReferencesPanel.tsx        # entries per style, missing-details marker
  components/library/DocumentDetailsDialog.tsx  # replaces the Rename dialog
  components/library/DocumentMenu.tsx           # opens it
  tests/e2e/author-year.spec.ts
```

## Complexity Tracking

- **No CSL/citeproc.** citeproc-py plus an APA CSL file would format references "properly", but it adds a dependency and a data format for one style, and still needs our own in-text joining and letter rules for the editor. A hand-written formatter for the subset above is about 150 lines with fixed test cases. Revisit if a second style is ever needed.
- **Name splitting is a heuristic** (arXiv only). The alternative, re-querying each arXiv paper's DOI at CrossRef for structured names, doubles the requests and doesn't exist for most preprints. Hand edits cover the misses.

## Scope Corrections Found While Planning

- The spec says letters tell apart "the same first author and year". They're assigned on the full **in-text name** instead: `Smith et al., 2020` and `Smith & Jones, 2020` read differently in the text, so they need no letter. Two different papers that both read `Smith et al., 2020` do.
- Edit details replaces the existing Rename dialog rather than sitting beside it: the title is one of the details, and two dialogs editing the same paper would be confusing.
