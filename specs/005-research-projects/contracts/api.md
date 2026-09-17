# API Contract: Research Projects

Base path: `/api`. Unauthenticated (Principle V).

## Projects

### POST /api/projects

Body: `{ "title": string }` (optional; default “Untitled project”). 201 `ProjectSummary`.

### GET /api/projects

200 `ProjectSummary[]` newest first.

### GET /api/projects/{project_id}

Touches `last_opened_at`. 200 `ProjectDetail` (title, timestamps, `documents: DocumentSummary[]`).

### PATCH /api/projects/{project_id}

Body: `{ "title": string }`. 200 `ProjectSummary`. 422 empty/too long.

### DELETE /api/projects/{project_id}

204. Removes the project and every paper, note, chat turn, article, highlight, and file under it (FR-015).

### POST /api/projects/{project_id}/documents

Same multipart as today’s paper upload (`file` or `url`). 201 `DocumentSummary` with `project_id`. 404 if the project is missing.

### GET /api/projects/{project_id}/documents

200 `DocumentSummary[]`.

## Desk

### GET /api/desk

```
{
  "projects": number,
  "papers": number,
  "ready": number,
  "notes_started": number,
  "articles_drafted": number,
  "items": DeskProject[]
}
```

`DeskProject`: id, title, paper_count, ready_count, has_notes, has_article, last_opened_at, created_at.

## Papers (unchanged paths, extra field)

`GET/PATCH/DELETE /api/documents/{id}`, file, status, highlights stay. `DocumentSummary` / `DocumentDetail` include `project_id`. DELETE no longer removes the project note, chat, or article.

## Notes

### GET /api/projects/{project_id}/note

Lazy-creates empty note. 200 `NoteRead`.

`PATCH /api/notes/{note_id}` and extend/accept/discard unchanged.

## Chat

### POST /api/projects/{project_id}/chat

Body: `ChatRequest` plus optional `focused_document_id`. SSE `complete` / `error` unchanged. 409 `{ "error": "not_ready" }` when no paper in the project is `ready`.

### GET /api/projects/{project_id}/chat

200 `ChatTurnRead[]`. `image_urls` are `/api/projects/{project_id}/chat/{turn_id}/image/{index}`.

## Article

### GET /api/projects/{project_id}/article

Lazy-creates empty `{ title: "", content: "" }`. 200 `ArticleRead`.

### PATCH /api/articles/{article_id}

Body: `{ "title"?: string, "content"?: string }`. 200 `ArticleRead`. Autosave from Write.

### POST /api/projects/{project_id}/article

Generate from project notes. 201 `ArticleRead`. 409 `no_notes`. 502 `generation_failed`. Replaces title+content on the same row.

`ArticleRead`: `{ id, title, content, updated_at, evaluation, pending_proposal }`.

### POST /api/articles/{article_id}/evaluate

Unchanged report shape. Uses project notes and `content` (parsed into sections for the evaluator).

### POST /api/articles/{article_id}/extend

Same body as note extend. 201 `NoteProposalRead`. Does not mutate `content`.

### POST /api/articles/{article_id}/proposal/accept | discard

Same accept/discard semantics as notes (FR-013).
