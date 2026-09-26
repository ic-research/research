# Implementation Plan: Article Export

**Branch**: `008-article-export` | **Date**: 2026-09-26 | **Spec**: [spec.md](./spec.md)

## Summary

Export the Write draft in three formats from a single dropdown next to Generate/Extend/Evaluate. Markdown and Docx are produced server-side from the article's stored HTML via a hand-written `HTMLParser`-based converter (no new HTML-parsing dependency); PDF is not generated server-side at all — it reuses the browser's print pipeline against a dedicated `@media print` stylesheet that hides app chrome, which the researcher saves as a PDF via the browser's own dialog. This avoids adding `weasyprint` (or any PDF-rendering library) for a single format when the other two formats don't need one.

## Technical Context

**Language/Version**: TypeScript on Next.js 16 + React 19; Python 3.12 FastAPI
**Primary Dependencies**: `python-docx` (already a dependency, used by ingestion); no new dependencies added.
**Storage**: No schema change — reads existing `article.content` / `article.title`.
**Testing**: pytest unit tests for HTML→Markdown and HTML→Docx conversion (headings, marks, lists, links, images, tables); manual/Playwright coverage for the Export menu and print stylesheet.

## Constitution Check

- **Principle VII (Simplicity/YAGNI)**: Chose `window.print()` over `weasyprint` specifically to avoid a new dependency for one of three formats — this is the deviation called out in spec.md, confirmed with the project owner rather than assumed.
- **Principle III (Provider-agnostic AI layer)**: N/A — export touches no LLM/embedding calls.
- **Principle IV (Composable agents)**: N/A — no agent graph involved.
- Deviation: PDF export is not a downloadable file from the backend, unlike Markdown/Docx (see spec.md's "Deviation from the original plan").

## Project Structure

```
apps/api/app/articles/export.py           # HTML → Markdown, HTML → Docx converters
apps/api/app/api/articles.py              # GET /api/articles/{id}/export?format=md|docx
apps/api/tests/unit/test_article_export.py
apps/web/lib/api.ts                       # exportArticle(): fetch + blob download
apps/web/components/article/ArticleView.tsx  # Export dropdown (PDF/Docx/Markdown)
apps/web/components/ui/ActionButton.tsx   # "default" (neutral) tone for the Export button
apps/web/app/globals.css                  # @media print stylesheet
```

## Complexity Tracking

None — no new dependencies, no schema migration, no new agent graph.
