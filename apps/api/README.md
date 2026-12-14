# IC Research — API

FastAPI backend: document ingestion, the concept-explainer agent, the notes
editor with AI-extend, article generation/evaluation, and their
Postgres/Qdrant/Redis data layer. See
[specs/002-document-ingestion-explainer](../../specs/002-document-ingestion-explainer/),
[specs/003-notes-editor](../../specs/003-notes-editor/), and
[specs/004-article-generation](../../specs/004-article-generation/) for the
feature specs, plans, and API contracts this implements.

## Prerequisites

- Python 3.12+
- PostgreSQL, Qdrant, and Redis reachable (either via `docker compose up -d postgres qdrant redis` from the repo root, or your own local instances)

## Setup

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env  # if you don't already have one — fill in DATABASE_URL etc. for your local services
```

`.env` is read relative to the current working directory, so keep one at `apps/api/.env` for running the API/worker locally (a separate root-level `.env` is what `docker compose` reads for the containerized `api`/`web` services — the two are independent).

## Database

```bash
alembic upgrade head                        # apply migrations
alembic revision --autogenerate -m "..."    # generate a new migration against a live, up-to-date DB
```

`--autogenerate` needs every model imported so it can see the full current schema — that's what `app/models/__init__.py` is for (it imports every model module) and why `alembic/env.py` imports `app.models`, not an individual model file. Importing only `app.models.base` here will make autogenerate think every existing table should be dropped, since none of them registered with `Base.metadata`.

After generating, **read the diff** before applying it — autogenerate compares against whatever's actually imported, not against your intent.

## Running locally

```bash
uvicorn app.main:app --reload                    # API on :8000
arq app.ingestion.job.WorkerSettings              # background ingestion worker (needs Redis)
```

Both must be running for uploads to actually finish processing — the API enqueues ingestion jobs, the worker executes them.

## Configuration (env vars — see `.env.example`)

- `MODEL_PROVIDER` (`anthropic` | `openai` | `openrouter` | `gemini` | `sarvam` | `bedrock`) and `EMBEDDING_PROVIDER` (`voyage` | `openai`) are the bootstrap defaults (constitution Principle III). The Settings UI stores overrides in a singleton `provider_settings` row; agents merge user values on top of `.env`. `GET/POST/PUT/DELETE /api/settings/providers` never returns raw API keys. `tests/unit/test_provider_factory.py` and `test_sarvam_provider.py` verify that the chat providers instantiate correctly. Voyage embeddings remain an env-only option — the UI lists OpenAI, because Anthropic, OpenRouter, Gemini and Sarvam have no embeddings API in this desk. Sarvam (spec 016) is Token Factory's OpenAI-compatible API at `https://api.sarvam.ai/v2`, keyed by `SARVAM_API_KEY`.
- Without a real API key for the configured provider, ingestion jobs will reach `failed` status at the embedding step (parsing/chunking/DB writes still succeed) — this is expected in a keyless dev setup, not a bug.

## Notes editor (003)

- One `note` row per document, created lazily on first `GET .../note` — there's no explicit "create a note" endpoint.
- At most one `note_proposal` row per note (`note_id` is its primary key, not a separate id) — requesting a new extension while one is pending overwrites it rather than erroring.
- `POST .../extend` never writes `note.content` — only `POST .../proposal/accept` and the researcher's own `PATCH` do (constitution Principle II, enforced structurally: they're different tables/columns, not just a convention).
- The note-extender agent (`app/agents/note_extender/graph.py`) is deliberately a single-node LangGraph graph — no retrieval step, unlike the explainer — since extending a note only needs the note's own text, already in hand.

## Article generation & evaluation (004)

- One `article` row per document (`document_id` is unique) — regenerating overwrites the same row in place rather than accumulating drafts.
- A section's identity is its position in the `sections` JSONB array, not a separate id column — `POST .../sections/{index}/revise` bounds-checks `index` before touching anything.
- `evaluation_report` is upserted only by `POST .../evaluate` — generating or revising the article never deletes or touches it. Staleness is computed at *read* time by comparing `evaluation_report.evaluated_article_version` to the article's current `updated_at`, not stored as its own flag. `article.updated_at` is set explicitly in `app/api/articles.py` rather than relied on from the column's `onupdate=func.now()` — the latter only fires against a real DB flush, which the fake test session can't simulate generically.
- `app/agents/article_writer/graph.py` holds two small graphs (`generate`, `revise_section`) since they're the same "notes-to-article" capability at two granularities; `app/agents/article_evaluator/graph.py` is a separate agent, per the spec's own naming.

## Tests

```bash
pytest tests/ -v
```

All tests use an in-memory fake DB session (`tests/conftest.py`) and mock the LLM/embeddings — no live Postgres/Qdrant/API keys required to run the suite. Per constitution Principle VI, tests assert structure/state transitions, never exact LLM wording.

Note: the fake session doesn't emulate real Postgres enum/type coercion — that class of bug only surfaces against a real database. If you change a model's column types, also smoke-test against a real `alembic upgrade head` before considering it done.
