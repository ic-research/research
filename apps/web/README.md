# Efficio Research — Web

Next.js frontend: the document library, PDF viewer with text-selection-to-chat,
the concept-explainer chat panel, the notes editor with AI-extend, and
article generation/evaluation. See
[specs/002-document-ingestion-explainer](../../specs/002-document-ingestion-explainer/),
[specs/003-notes-editor](../../specs/003-notes-editor/), and
[specs/004-article-generation](../../specs/004-article-generation/) for the
features this implements.

## Prerequisites

- Node 20+
- The API running (see [apps/api/README.md](../api/README.md)) — set `NEXT_PUBLIC_API_BASE_URL` if it's not at the default `http://localhost:8000`

## Setup

```bash
npm install
```

## Running locally

```bash
npm run dev      # dev server on :3000
```

## Tests

```bash
npx tsc --noEmit         # typecheck
npm run lint             # ESLint (flat config, eslint-config-next)
npm run build            # production build
npx playwright test      # e2e (see tests/e2e/) — installs its own Chromium via `npx playwright install chromium`
```

The e2e tests mock the backend at the network layer (`page.route`), so they only need the frontend dev server running, not the full stack. They render a real PDF fixture (`tests/fixtures/sample.pdf`) through `react-pdf`/pdf.js in a real headless browser.

## Notable gotchas

- `react-pdf` (pdf.js) touches browser-only globals (`DOMMatrix`, canvas) at module-evaluation time and will crash Next's SSR pass if imported into a component that server-renders. `PdfViewer` is loaded via `next/dynamic(..., { ssr: false })` in `app/documents/[id]/page.tsx` for exactly this reason — don't import it directly into a server-rendered path.
- `NotesEditor`'s "Extend selection" button reads `textarea.selectionStart`/`selectionEnd` directly from the DOM ref at click time, not from a cached `onSelect` event — an `onSelect`-based approach doesn't reliably fire for a keyboard select-all before the button click, which is also why the e2e test drives selection via `element.setSelectionRange(...)` rather than a `Ctrl+A` keypress.
- `ArticleView` treats a `404` from `GET .../article` as "no article yet" (`null`), not an error — a document with notes but no generated draft is an expected, normal state, not a failure to surface to the researcher.
