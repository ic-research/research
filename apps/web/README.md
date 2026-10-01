# IC Research — Web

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
- **Docker Compose's anonymous `node_modules`/`.next` volumes for the `web` service don't refresh on a normal `docker compose up -d --build`.** They're created once and reused across rebuilds, so adding/removing an npm dependency (e.g. `lucide-react`, `react-markdown`) silently keeps serving the *old* `node_modules` until you force a refresh: `docker compose up -d --build --renew-anon-volumes web`.

## Design system (theme)

Colors are semantic CSS variable tokens defined in `app/globals.css` (`:root` = light, `.dark` = dark) and mapped to Tailwind utilities in `tailwind.config.ts` (`bg-background`, `text-foreground`, `bg-card`, `border-border`, `bg-primary`, etc.) — components should always use these tokens, never raw Tailwind colors or `dark:` variants, so the whole app reacts to a single class toggle.

- `components/theme/ThemeProvider.tsx` holds the current theme in React state (client-only, `localStorage` key `ic-research-theme`, defined in `lib/themeStorage.ts`) and toggles the `dark` class on `<html>`. A theme saved under the pre-rename key `efficio-theme` is moved to the new key on first load, so it isn't lost.
- `app/layout.tsx` also inlines a small blocking `<script>` that applies the saved theme *before* React hydrates, so there's no flash of the wrong theme on load. This intentionally mutates `<html>`'s class ahead of hydration, which is why that element has `suppressHydrationWarning` — the resulting warning is expected and documented, not a bug to chase.
- The toggle lives on `/settings` (`useTheme()` from `ThemeProvider`). Dark is the default when nothing is stored yet.
