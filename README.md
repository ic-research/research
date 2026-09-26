# IC Research

An AI-assisted platform for reading research papers, taking notes, and turning
those notes into an article — built to help you read and learn, not to read
or write on your behalf. Every AI action is explicitly triggered and never
final until you accept it (see [Principles](#principles) below).

Three things it does:

1. **Read & learn** — upload a PDF/Docx, read it in-app, select a passage, and
   get an explanation grounded in that document's own content.
2. **Take notes** — write your own notes alongside the paper, autosaved as you
   type, with an on-demand "extend this passage" AI action you can accept or
   discard.
3. **Write an article** — turn your notes into a draft article, with an
   evaluation pass checking it against what you actually wrote, and the
   ability to revise a single section without regenerating the rest.

## Status

| Feature | Spec | Status |
|---|---|---|
| Platform baseline (scope, requirements, architecture) | [specs/001-agentic-research-platform](specs/001-agentic-research-platform/) | ✅ Done |
| Document ingestion, PDF viewer, concept-explainer chat | [specs/002-document-ingestion-explainer](specs/002-document-ingestion-explainer/) | ✅ Done |
| Notes editor with AI-extend | [specs/003-notes-editor](specs/003-notes-editor/) | ✅ Done |
| Notes-to-article generation + evaluation | [specs/004-article-generation](specs/004-article-generation/) | ✅ Done |
| Research projects (multi-paper workspaces) | [specs/005-research-projects](specs/005-research-projects/) | ✅ Done |
| Article rich editor (Tiptap) | [specs/006-article-rich-editor](specs/006-article-rich-editor/) | ✅ Done |

All six feature specs are implemented end-to-end: project-based multi-paper workspaces, document ingestion with concept-explainer chat, notes with AI-extend, article generation/evaluation, and a full Tiptap rich editor in Write.

## Tech stack

- **Frontend**: Next.js (App Router) + Tailwind CSS
- **Backend**: FastAPI (Python)
- **Relational data**: PostgreSQL
- **Vector store**: Qdrant (per-document-scoped retrieval)
- **Cache/queue**: Redis (background ingestion jobs via `arq`)
- **Agents**: LangChain (provider-agnostic LLM/embeddings) + LangGraph (agent graphs)

## Project structure

```text
apps/
├── api/        # FastAPI backend — see apps/api/README.md
└── web/        # Next.js frontend — see apps/web/README.md
specs/          # Spec Kit: one directory per feature (spec → plan → tasks)
.specify/       # Spec Kit tooling + the project constitution
docker-compose.yml
```

## Quickstart

```bash
docker compose up -d postgres qdrant redis
```

```bash
cd apps/api
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp ../../.env.example .env   # fill in DATABASE_URL / API keys for your local setup
alembic upgrade head
uvicorn app.main:app --reload &
arq app.ingestion.job.WorkerSettings &
```

```bash
cd apps/web
npm install
npm run dev
```

Then open `http://localhost:3000/library`, upload a PDF, and open it once it's
`ready`. Without a real `ANTHROPIC_API_KEY`/`VOYAGE_API_KEY` (or the OpenAI,
OpenRouter, or Gemini equivalents) in `.env`, ingestion will reach a `failed` status at the
embedding step and chat/extend calls will fail — parsing, chunking, and all
the CRUD around them still work end-to-end without any key.

See [apps/api/README.md](apps/api/README.md) and [apps/web/README.md](apps/web/README.md)
for env vars, running tests, and stack-specific gotchas.

## Spec-driven development

This project is built through [GitHub Spec Kit](https://github.com/github/spec-kit):
every feature gets its own `specs/NNN-feature-name/` directory carrying
`spec.md` (what & why, no implementation details) → `plan.md` (architecture,
tech decisions) → `tasks.md` (dependency-ordered, per-user-story task list),
produced via the `/speckit-specify` → `/speckit-plan` → `/speckit-tasks` →
`/speckit-implement` skills in that order. [.specify/memory/constitution.md](.specify/memory/constitution.md)
holds the project's governing principles (provider-agnostic AI, human stays
the editor of record, local-first simplicity, and more) that every plan is
checked against.

## Principles

The constitution's short version:

- **You're always the editor.** AI explains, suggests, and drafts only when
  you ask; nothing it produces is final until you accept it, and AI-authored
  text is always visually distinct from your own until then.
- **Swappable AI provider.** The configured LLM/embedding provider is an
  environment variable, never hardcoded — verified by tests that pass
  identically regardless of which provider is active.
- **Local-first, single-user.** No accounts, no multi-tenancy, by design.
- **Tests assert structure, not wording.** Automated tests check state
  transitions, schemas, and error handling — never a model's exact output.

## Tests

```bash
cd apps/api && pytest tests/ -v
cd apps/web && npx tsc --noEmit && npm run lint && npm run build && npx playwright test
```
