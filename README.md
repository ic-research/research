<p>
  <img src="docs/brand/ic-research-logo.png" alt="I/C Research" width="280">
</p>

# IC Research

**v0.0.1**

An AI-assisted platform for reading research papers, taking notes, and turning
those notes into an article — built to help you read and learn, not to read
or write on your behalf. Every AI action is explicitly triggered and never
final until you accept it (see [Principles](#principles) below).

What it does:

1. **Read & learn** — upload a PDF/Docx, or import a paper from an arXiv link
   or a DOI, read it in-app, select a passage, and get an explanation grounded
   in that document's own content.
2. **Take notes** — write your own notes alongside the paper, autosaved as you
   type, with an on-demand "extend this passage" AI action you can accept or
   discard. Passages quoted from a paper remember where they came from.
3. **Write an article** — turn your notes into a draft article with numbered
   citations that open the source paper at the cited page, an evaluation pass
   checking it against what you actually wrote (including claims with no
   citation), and export to Markdown, Word or PDF.
4. **Find anything** — search every project from the top bar: titles, notes
   and drafts by their words as you type, and passages from any paper by
   their meaning, each opening at its page.
5. **Keep a library** — file papers into categories, and import a Zotero or
   Mendeley library (BibTeX, RIS, or Zotero RDF) with the PDFs you already have.

## Status

| Feature | Spec | Status |
|---|---|---|
| Platform baseline (scope, requirements, architecture) | [specs/001-agentic-research-platform](specs/001-agentic-research-platform/) | Done |
| Document ingestion, PDF viewer, concept-explainer chat | [specs/002-document-ingestion-explainer](specs/002-document-ingestion-explainer/) | Done |
| Notes editor with AI-extend | [specs/003-notes-editor](specs/003-notes-editor/) | Done |
| Notes-to-article generation + evaluation | [specs/004-article-generation](specs/004-article-generation/) | Done |
| Research projects (multi-paper workspaces) | [specs/005-research-projects](specs/005-research-projects/) | Done |
| Article rich editor (Tiptap) | [specs/006-article-rich-editor](specs/006-article-rich-editor/) | Done |
| Citations & references (grounded in quoted notes) | [specs/007-citations-references](specs/007-citations-references/) | Done |
| Article export (Markdown, Word, PDF via print) | [specs/008-article-export](specs/008-article-export/) | Done |
| arXiv / DOI import | [specs/009-arxiv-doi-import](specs/009-arxiv-doi-import/) | Done |
| Cross-project search (words and meaning) | [specs/010-cross-project-search](specs/010-cross-project-search/) | Done |
| Author-year citations | [specs/011-author-year-citations](specs/011-author-year-citations/) | Done |
| Merged adjacent citations | [specs/012-merged-citations](specs/012-merged-citations/) | Done |
| Amazon Bedrock, and a model choice per task | [specs/013-bedrock-models](specs/013-bedrock-models/) | Done |
| Paper library | [specs/014-paper-library](specs/014-paper-library/) | Done |
| Import from Zotero and Mendeley | [specs/015-reference-manager-import](specs/015-reference-manager-import/) | Done |

v0.0.1 is the first public release. Specs 001 through 015 are in this tree.
Later releases can still change setup and behaviour while the version stays
below 1.0.0.

## Tech stack

- **Frontend**: Next.js (App Router) + Tailwind CSS
- **Backend**: FastAPI (Python)
- **Relational data**: PostgreSQL
- **Vector store**: Qdrant (one shared collection: chat retrieves within a project's papers, search spans every project)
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

You need one chat key and one embedding key. Chat can be Anthropic, OpenAI,
OpenRouter, Gemini, or Amazon Bedrock. Embeddings can be Voyage, OpenAI, or
Bedrock. Anthropic, OpenRouter, and Gemini have no embeddings API here, so
pair them with Voyage or OpenAI embeddings.

```bash
docker compose up -d postgres qdrant redis
```

```bash
cd apps/api
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp ../../.env.example .env   # fill in DATABASE_URL and your keys
alembic upgrade head
uvicorn app.main:app --reload &
arq app.ingestion.job.WorkerSettings &
```

```bash
cd apps/web
npm install
npm run dev
```

Then open `http://localhost:3000`, choose **Upload** to add a PDF (or paste an
arXiv link or DOI), and open the paper once it's `ready`. Without a real key
in `.env`, ingestion reaches `failed` at the embedding step, and chat and
extend calls fail. Parsing, chunking, and the rest of the desk still work.
Search still finds projects, papers, notes, and drafts by their words. Searching
passages by meaning needs the embedding key.

Two optional settings in `.env` (both documented in `.env.example`):
`UNPAYWALL_EMAIL` lets DOI import find free copies of published papers (many
publisher sites block automatic downloads), and `SEARCH_MIN_SIMILARITY` tunes
how close a passage must be to appear in meaning search (default 0.38).

See [apps/api/README.md](apps/api/README.md) and [apps/web/README.md](apps/web/README.md)
for env vars, running tests, and stack-specific gotchas.

## Security

There is no login. The app is for one person, on that person's machine. Do not
put ports 3000, 8000, 5432, 6333, or 6379 on a network other people can reach.
The Postgres user and password in `docker-compose.yml` are `ic_research` /
`ic_research`, a local default.

Keep keys in `.env`. That file is gitignored.

Details and where to report a problem: [SECURITY.md](SECURITY.md).
hello@intelligencepercompute.com and kailash@intelligencepercompute.com.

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

## License

Copyright (C) 2026 Intelligence per Compute.
Licensed under the GNU Affero General Public License v3.0. See [LICENSE](LICENSE).

Contact: hello@intelligencepercompute.com and kailash@intelligencepercompute.com.

If you serve a modified version over a network, the AGPL requires you to offer
its complete source to the people who use it.
