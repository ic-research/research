# Tasks: Article Export

- [x] T001 Spec and plan (retroactive — see spec.md's Input note)
- [x] T002 Backend: HTML → Markdown converter (`export.py`) — headings, marks, lists, links, images, code, blockquotes, tables
- [x] T003 Backend: HTML → Docx converter (`export.py`) — headings, marks, lists, blockquotes, image placeholders
- [x] T004 API: `GET /api/articles/{id}/export?format=md|docx` returning an attachment download
- [x] T005 Frontend: Export dropdown in the Write toolbar (PDF/Docx/Markdown), `exportArticle()` blob-download helper
- [x] T006 Frontend: print stylesheet (`@media print`) hiding app chrome, styling the article for a printed page
- [x] T007 Unit tests: 17 cases covering Markdown and Docx conversion
- [x] T008 Clean up dead imports (`Pt`, `RGBColor`, `WD_ALIGN_PARAGRAPH` in `export.py`; `pytest` in the test file)
- [x] T009 Run full backend + frontend test suites, verify the Export menu live in the browser, then commit
- [x] T010 Fix toolbar overflow: 4 buttons (Regenerate/Extend/Evaluate/Export) clipped by the panel's `overflow-hidden` at narrower widths — added `flex-wrap` so the row wraps instead of clipping
- [x] T011 Fix Export dropdown clipping: `right-0` anchor overflowed past the panel's left edge once Export wrapped to its own row — switched to `left-0`
- [x] T012 Actually fix the clipping (T011 only moved which edge overflowed — `overflow-hidden` on the panel clips an absolutely-positioned descendant regardless of z-index or anchor side): extracted `ExportMenu.tsx`, portaled to `document.body` like `Modal`/`BusyOverlay`, positioned from the trigger's `getBoundingClientRect()` and clamped to the viewport width; added click-outside and Escape to close, which didn't exist before
