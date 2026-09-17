# Implementation Plan: Article Rich Editor

**Branch**: `006-article-rich-editor` | **Date**: 2026-09-17 | **Spec**: [spec.md](./spec.md)

## Summary

Write uses TipTap (ProseMirror) restyled to Ink Teal. Persist HTML in `article.content`. Convert leftover markdown on load. Images stay data URLs. The toolbar matches the open-source Simple Editor feature set (marks, lists, links, alignment, tables, find) without importing that template’s SCSS/mobile chrome.

## Technical Context

**Language/Version**: TypeScript on Next.js 16 + React 19; Python 3.12 FastAPI  
**Primary Dependencies**: TipTap 2 (`@tiptap/react`, StarterKit, Color, TextStyle, FontFamily, Image, Placeholder, Underline, Link, Highlight, TextAlign, TaskList, Superscript, Subscript, Table)  
**Storage**: Existing `article.content` Text column (HTML). No migration.  
**Testing**: pytest for HTML→sections; Playwright for toolbar + persist + generate.

## Constitution Check

- III/IV: No new LLM providers or graphs; generate/evaluate/extend stay on existing graphs.
- VII: No image CDN, no TipTap Cloud/Agent editor, no CLI template dump; data URLs keep images with the draft.
- Deviation: none. Desktop-only toolbar (no mobile collapse).

## Project Structure

```
apps/web/components/article/RichEditor.tsx
apps/web/components/article/ArticleToolbar.tsx
apps/web/components/article/fontSize.ts
apps/web/lib/articleHtml.ts
apps/api/app/articles/markdown.py   # HTML → sections
```

## Complexity Tracking

None.
