# Implementation Plan: Citations & References

**Branch**: `007-citations-references` | **Date**: 2026-09-26 | **Spec**: [spec.md](./spec.md)

## Summary

Citations are attached **deterministically after generation**, not by asking the LLM to self-report them — the writer never sees or reasons about citations at all. A new `source_excerpt` table records `{quoted_text, document_id, page}` whenever the researcher quotes a PDF passage into notes. After `article_writer` generates or revises a section, a pure post-processing pass (`app/articles/citations.py`, sibling to the existing `markdown.py`) scans the new HTML for substrings matching any of the project's source excerpts — reusing the same whitespace-tolerant matching already used by `insert_after_passage` for Extend/Accept — and inserts a numbered `<span data-citation>` marker after each match it finds, building `Article.references` from the matches. This makes citation correctness a property of deterministic string matching, not LLM behavior (constitution Principle VI).

## Technical Context

**Language/Version**: TypeScript on Next.js 16 + React 19; Python 3.12 FastAPI
**Primary Dependencies**: None new — reuses `HTMLParser`-based matching already in `app/articles/markdown.py`; the citation TipTap node is hand-written like the existing `fontSize.ts` extension.
**Storage**: New `source_excerpt` table (project-scoped, matching `note`/`article`'s one-per-project pattern where relevant — excerpts are many-per-project); `article.references` JSONB column (Alembic migration, à la spec 007's original Architecture Decisions table).
**Testing**: pytest for the citation-matching module (given excerpts + HTML, assert correct `[N]` placement and reference list) and for the "Add to notes" endpoint recording an excerpt; Playwright for quote→generate→citation→click-to-source and for the evaluator's unsupported-claim finding.

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Where citations are decided | Deterministic post-processing after generate/revise, not the LLM | The model can't be trusted to cite correctly or consistently (Principle VI); a substring match either exists or it doesn't. |
| Matching algorithm | Reuse `find_plain_text_span`'s whitespace-tolerant substring match | Already battle-tested for this exact class of problem (Extend/Accept); avoids inventing a second matching strategy. |
| Provenance capture point | A new `POST /api/projects/{id}/notes/quote` endpoint, replacing the current client-only append+patch for "Add to notes" | Today the quote's document/page never reaches the backend at all (`onAddToNotes(text: string)` all the way down) — recording the excerpt must happen where the source is still known, and atomically with the note-content append. |
| Citation UI element | A new inline, atomic TipTap Node (`citationNode.ts`, alongside the existing `fontSize.ts` extension) rendering `<span class="citation">[N]</span>`, styled to look like a superscript | Marks style existing text (bold/italic); a citation is new standalone content, which is what TipTap Nodes are for. Not a real `<sup>`: the already-registered Superscript mark's parse rule is an unconditional `{ tag: 'sup' }` with no way to prioritize past it, confirmed live to silently strip data-doc/data-page on load. |
| Click-to-source navigation | Reuse Paper peek, switching its document if the citation points to a different paper than the one currently peeked | Paper peek already renders a PDF alongside Write; no need for a second viewer surface. |

## Constitution Check

- **Principle II (Human stays editor of record)**: Citations are inserted automatically but are ordinary editable content once in the article — the researcher can delete or edit around them like any other text; nothing about a citation is protected/locked.
- **Principle III (Provider-agnostic AI layer)**: No new LLM calls are added for citations themselves — same `get_chat_model()` calls as today for generate/revise; citation attachment is plain Python string matching, no model involved.
- **Principle IV (Composable agents)**: `article_writer`'s graphs are unchanged internally; citation attachment is a new step in the *route handler* (articles.py), after the graph returns, not a new graph node — keeps the graphs themselves free of a concern (citations) that has nothing to do with drafting.
- **Principle VI (Test the contract, not the model)**: Directly satisfied by design — citation tests assert on the deterministic matching function's output given fixed inputs, never on what the LLM chose to write.
- **Principle VII (Simplicity/YAGNI)**: No new dependency; the matching algorithm and TipTap Node pattern both already exist in this codebase and are extended, not reinvented.

## Project Structure

```
apps/api/app/models/source_excerpt.py         # new model
apps/api/alembic/versions/00XX_source_excerpts_and_references.py
apps/api/app/articles/citations.py            # attach_citations(html, excerpts) -> (html, references)
apps/api/app/api/notes.py                     # POST /api/projects/{id}/notes/quote
apps/api/app/api/articles.py                  # generate/revise call attach_citations before saving
apps/api/app/agents/article_evaluator/graph.py   # + unsupported-claim finding category
apps/web/components/article/citationNode.ts   # TipTap Node, alongside fontSize.ts
apps/web/components/article/ArticleToolbar.tsx   # manual "insert citation" control
apps/web/components/viewer/PdfViewer.tsx      # onAddToNotes gains {document_id, page}
apps/web/components/research/ResearchWorkspace.tsx  # threads source through to the quote endpoint; Paper peek document-switch on citation click
apps/web/lib/api.ts                           # quoteToNotes(), citation types
```

## Complexity Tracking

The "Add to notes" append path changes from purely client-side (format text → `patchNote`) to a dedicated endpoint that does the append and the provenance record together. This is the one real structural change outside pure addition — called out here because it touches an existing, already-shipped flow (spec 002/003) rather than only adding new surface area.

## Scope corrections found during implementation

- **No "revise-section" route exists.** `article_writer/graph.py` has a `revise_section` graph, but spec 006's rich-editor rewrite never wired an API route to it — Write only ever calls `generate_article`. T008 wires `attach_citations` into `generate_article` only; there is no second call site today.
- **`generate_article` had to stop storing markdown.** It previously saved `sections_to_content()`'s markdown-ish output (`## Heading\n\nBody`), relying on the frontend's `toEditorHtml()` to upconvert to real HTML on first load. A raw `<span>` citation marker embedded in that markdown-ish text would get HTML-escaped by that same upconversion and render as literal text. Added `sections_to_html()` (mirrors `toEditorHtml()`'s conversion, server-side) so generated content is real HTML from the moment it's saved — visually identical to before, but now safe for `attach_citations` to write into.
