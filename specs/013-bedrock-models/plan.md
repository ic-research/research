# Implementation Plan: Amazon Bedrock Models and Per-Task Model Choice

**Branch**: `013-bedrock-models` | **Date**: 2026-10-19 | **Spec**: [spec.md](./spec.md)

## Summary

The work splits into three layers:

- **Provider.** Bedrock becomes a fifth chat provider and a second embedding provider (third, counting Voyage) behind the existing factories. It's authenticated with a Bedrock API key and a region through `langchain-aws`, which supports API keys directly.
- **Per-task choice.** The chat factory takes a **task** (`chat`, `writing`, `evaluate`, `extend`). The runtime resolves each task to a model choice: its override, or the default. The default is the existing `chat_provider`/`chat_model_name`, so settings saved before this feature behave exactly as before (FR-007).
- **Embedding indexes.** The vector store becomes a set of **embedding indexes**, one Qdrant collection per embedding model, with one active index. Changing the model builds the new index in the background from the chunk text already in Postgres, and only then makes it active (FR-009 to FR-011). This also fixes today's silent breakage when the embedding model changes.

## Technical Context

**Language/Version**: Python 3.12 FastAPI, arq worker. TypeScript on Next.js 16 + React 19.

**Primary Dependencies**:
- **Add `langchain-aws==1.9.0`.** It requires `langchain-core>=1.6.10` (installed: 1.6.5) and `boto3>=1.43.64`.
- **What 1.9.0 provides.** Checked in its source:
  - `ChatBedrockConverse(api_key=…)` takes a Bedrock API key. It injects a static bearer-token provider into a fresh botocore session and sets `auth_scheme_preference="httpBearerAuth"`, for both the `bedrock-runtime` client and the `bedrock` control-plane client.
  - `create_aws_client(service_name, region_name, api_key=…)` builds the same kind of client for our own control-plane calls.
  - `BedrockEmbeddings` has no `api_key` field, but it accepts a ready `client=`, so we pass one built by `create_aws_client`.
  - `with_structured_output` defaults to tool calling (`function_calling`), which is what our agents use.

**Storage**: Migration `0016`:
- four columns on `provider_settings`;
- a new `embedding_index` table;
- a new `embedding_index_document` table;
- new Qdrant collections, one per embedding model. The existing `document_chunks` collection is adopted as the current model's index without being copied.

**Testing**:
- **pytest:** unit tests for runtime resolution, the catalog builder (botocore `Stubber` with recorded response shapes), error mapping and redaction, and index bookkeeping. Contract tests for the Settings endpoints. Integration tests for the rebuild job against the test Qdrant.
- **Playwright** with a mocked API, for the Settings UI and the Chat image warning.
- **Live checks** with the researcher's own key (T006, T015). Listing models costs nothing; model and embedding calls are billed, so those checks ask first.

## Data Model

### `provider_settings` (existing singleton) gains four columns

| column | type | meaning |
|---|---|---|
| `bedrock_api_key` | Text, null | Bedrock API key. Masked on read like the other keys. |
| `bedrock_region` | String, null | For example `us-east-1`. |
| `task_models` | JSONB, null | `{"chat": {"provider", "model", "accepts_images"}, "writing": …, "evaluate": …, "extend": …}`. A missing task follows the default. |
| `chat_model_accepts_images` | Boolean, null | Whether the default model reads images, as the live Bedrock list said when it was chosen. It only applies to a default set in Settings, and the curated catalog answers for its own models. (Added in T003: the default has no JSON entry to carry the flag.) |

- **The default** stays in `chat_provider`/`chat_model_name`, merged with `.env` as today.
- **`.env` bootstrap:** `BEDROCK_API_KEY` and `BEDROCK_REGION` are optional, with the same precedence as the other keys. `MODEL_PROVIDER=bedrock` is valid.
- **`accepts_images`:**
  - For the curated providers it comes from their catalog. Each curated model gains an `images` flag.
  - For Bedrock, the client sends the value it read from the live list (`IMAGE` in `inputModalities`).
  - A custom model ID stores `null` (unknown), and then Chat shows no warning.

### `embedding_index` (new)

`id`, `provider`, `model_name`, `collection` (unique), `dimension` (null until the first vector), `status` (`ready` | `building` | `failed` | `cancelled`), `active` (bool, with a partial unique index so only one row is true), `documents_total`, `documents_done`, `error` (text), `similarity_cutoff` (float), `created_at`, `updated_at`. The pair (`provider`, `model_name`) is unique.

### `embedding_index_document` (new)

`index_id`, `document_id`. The primary key is the pair, and both are foreign keys that cascade on delete. A row means the document's chunks are in that index. This is what makes a rebuild resumable (FR-010) and lets us check that an index is "complete and current" (FR-011): it's current when every ready document has a row.

## Design Decisions

1. **One resolution point for models.**
   - `ProviderRuntime` gains `bedrock_api_key`, `bedrock_region` and `task_models`.
   - `runtime.model_for(task) -> ModelChoice(provider, model, accepts_images)` returns the override, or the default.
   - `get_chat_model(task="default")` stays `lru_cache`d, keyed by task, and is cleared by `set_provider_runtime` as today.
   - The five agent call sites pass their task:
     - explainer → `chat`;
     - article_writer, both nodes → `writing`;
     - article_evaluator → `evaluate`;
     - note_extender, used by both notes and article Extend → `extend`.
   - Constitution Principle III is unchanged: vendor SDKs are still chosen only in `app/providers/`.

2. **Bedrock clients.** Built with `ChatBedrockConverse(model=choice.model, base_model_id=…, provider=…, region_name=region, api_key=SecretStr(key), config=Config(retries={"mode": "adaptive", "total_max_attempts": 4}, read_timeout=300))`, then `max_tokens` set to the model's known output limit, capped at 16,384. Found in T007:
   - **The base model and maker must be passed.** langchain-aws reads the maker and tool-calling support from the model ID. Its region-prefix list lacks `in.`, and it matches tool choice on the foundation model ID, so `in.openai.…` and `global.openai.…` profiles would lose the forced tool calling that structured answers rely on. `foundation_model_id()` strips any known profile prefix.
   - **The output limit must be set.** Left unset, Bedrock uses each model's own default, which is small for some (Llama). Where the limit is unknown, it's left to Bedrock, rather than sending a number the model might refuse.
   - Adaptive retries handle brief throttling before it counts as a failure (FR-012).
   - Embeddings use `BedrockEmbeddings(model_id=…, client=create_aws_client("bedrock-runtime", region, api_key=…))`.
   - The API and the worker already call `refresh_provider_runtime` before work, so a changed key reaches the next task without a restart (FR-005).

3. **The live model list** lives in `app/providers/bedrock_catalog.py`. `list_bedrock_models(key, region)` makes three control-plane calls:
   - `list_foundation_models()`;
   - `list_inference_profiles(typeEquals="SYSTEM_DEFINED")`, paginated;
   - `get_foundation_model_availability(modelId)` for each candidate, run concurrently. If the key isn't allowed this call (T006 checks), availability is reported as `unknown` and Test becomes the check.

   It then builds the entries:
   - **Chat:** `outputModalities ∋ TEXT`, `inputModalities ∋ TEXT`, and not an embedding model.
   - **Embedding:** `outputModalities ∋ EMBEDDING`.
   - **Excluded:** models that only make images, video or speech (spec edge case), and models whose only inference type is `PROVISIONED`.
   - **How a model is called:** one with `ON_DEMAND` is listed under its model ID. One with only `INFERENCE_PROFILE` gets one entry per system profile containing it (`us.` / `eu.` / `apac.` / `global.`), listed under the profile ID and labelled, for example, "Claude Sonnet 4.5 · US cross-region" (FR-002, scenario 1.2).
   - **Fields:** each entry carries `id`, `name`, `provider`, `accepts_images`, `legacy` (lifecycle `LEGACY`), `available`, and `reason` when unavailable.

   The result is cached in-process for 10 minutes, keyed by region and a hash of the key. `?refresh=1` bypasses the cache.

4. **Connection errors** map botocore `ClientError` codes and transport errors to the spec's reasons (FR-003):
   - `UnrecognizedClientException` and 401/403 on the key → `key_refused`;
   - `ExpiredTokenException`, or a message mentioning expiry → `key_expired`;
   - `EndpointConnectionError` on a bad region → `region_unsupported`;
   - other transport errors → `network`.

   Listing never writes settings.

5. **Task failures** go through `app/providers/errors.py`. `describe_failure(exc, task, choice) -> str` replaces `str(exc)` in the five agents' `except` blocks. They already return `{"status": "failed", "error": …}`, and each route already shows it where that task reports errors today.
   - The message names the task, the provider and the model, then gives the cause. For example: "Article writing (Bedrock · us.anthropic.claude-sonnet-4-5…): this account doesn't have access to the model."
   - It covers throttling after retries, access denied, a model unavailable in the region, a model that doesn't support on-demand calls, refused or expired keys, and structured output the model can't produce.
   - Every message passes through `redact()`, which removes any configured key's value (FR-013).

6. **Test** is `POST /settings/providers/test {task}`, or `{provider, model}` for a choice not yet saved. It sends one minimal structured request (`with_structured_output(_Ping)`, "Answer ok=true", a small token limit) through the same factory, and returns `{ok, latency_ms}` or `{ok: false, message}` from `describe_failure` (FR-008). It's a billed call, and the UI says so in its tooltip.

7. **Settings API.**
   - `GET /settings/providers` adds:
     - `bedrock_api_key_set` and `_masked`, and `bedrock_region`;
     - `tasks` (each task's resolved choice and whether it follows the default);
     - `default_accepts_images`;
     - `providers_ready` (`{provider: bool}`; Bedrock needs both a key and a region);
     - `embedding` (the active index and any building one, with progress).
   - `PUT` accepts `bedrock_api_key`, `bedrock_region` and `tasks`. A task set to `null` follows the default again. It rejects a task or default whose provider isn't ready (422 `provider_not_ready`).
   - New endpoints:
     - `GET /settings/providers/bedrock/models[?refresh=1]` → `{region, fetched_at, chat: […], embedding: […]}`, or 4xx/502 with `{error, message}`.
     - `GET /settings/embeddings` → active and other indexes, plus `papers` and `passages` counts for the confirmation.
     - `POST /settings/embeddings/switch {provider, model, confirm}` and `POST /settings/embeddings/resume`.
   - A `PUT` that changes the embedding model while papers are indexed returns 409 `reindex_required` with the counts, so the change can't skip the confirmation (FR-009).

8. **Embedding indexes.** `app/search/indexes.py` handles bookkeeping:
   - **Adopting today's index:** on first use, if no index row exists, the current runtime embedding model is recorded as the active, ready index, with `collection = settings.qdrant_collection` (`document_chunks`) and a row in `embedding_index_document` for every document with chunks. Nothing is re-embedded and nothing is copied.
   - **Naming:** a new index's collection is `chunks__{provider}__{slug(model)}`.
   - **Writing:** ingestion embeds into the active index and into any `building` one, each with its own model. Point IDs are the `ChunkRef` IDs, the same in every collection.
   - **Reading:** Chat retrieval and meaning search read the active index's collection and its `similarity_cutoff`.
   - **Deleting:** removing a paper removes its points from every index's collection. Its `embedding_index_document` rows cascade.
   - **Cut-offs:**
     - `text-embedding-3-large` is 0.38 (spec 010's calibration).
     - Other models get a provisional value from a small table, falling back to `search_min_similarity`.
     - T015 calibrates the Bedrock model the researcher picks, after asking, because it's billed.
   - **Runtime embedding model:** this is the active index's model. Settings' `embedding_provider`/`embedding_model_name` are written when an index becomes active, so Reset and `.env` stay meaningful.

9. **The rebuild job** is the arq task `rebuild_embedding_index(index_id)`.
   - **Indexing a paper:** for each ready document without a row for this index, it reads its `ChunkRef`s (text, index, locator), embeds them in batches, upserts with the same IDs and payload as ingestion, inserts the row, and bumps `documents_done`.
   - **Cancelling:** before each document it re-reads the index's status and stops if `cancelled`.
   - **When done:** every ready document has a row, so in one transaction it marks the index `ready` and flips `active`, writes the embedding fields to `provider_settings`, and refreshes the runtime.
   - **On failure:** after the client's retries, it sets `failed` with `describe_failure`'s text, and the previous index stays active. Resume re-enqueues the job, which skips documents already done.
   - **Switching:** `POST /switch` either creates the index row (status `building`) or reuses it.
     - If there's nothing to index (no papers, or switching back to an index that's already current), it activates at once (scenarios 4.6 and 4.7).
     - Otherwise it cancels any other `building` index and enqueues the job.

10. **The Settings UI**, at `components/settings/`, is split into sections. The current 467-line form becomes a container for them:
    - **`ConnectionsSection`:** a row per provider: key field and status. Bedrock adds a region select (Bedrock regions, plus Other) and a status line: "Connected · 38 chat, 6 embedding models · Refresh", or the specific error.
    - **`ModelsSection`:** a Default row and a row for each of Chat, Article writing, Evaluate and Extend. Each row has "Follow default" or a provider and a model, and a Test button.
      - Providers that aren't ready are disabled, with "Add a key above".
      - **`ModelPicker`** gives the curated providers a select plus Custom. For Bedrock it's a searchable list grouped by model provider, with badges for Images and Legacy. Unavailable models show their reason and can't be chosen. Custom ID is the last option.
      - A saved choice the region no longer lists is flagged.
    - **`EmbeddingsSection`:**
      - It shows the active model.
      - Changing it asks for confirmation inline, in the section, rather than in a dialog. The craft floor rules out a modal for a task that needs neither interruption nor protected focus. It shows N papers, M passages and "billed by the provider". (Changed in T014.)
      - While building it shows a progress bar.
      - If the build failed, it shows why it stopped, how far it got, and a Resume button.
      - Building progress is polled every 2 s while a build runs.
    - **Chat image warning:** `ChatPanel` reads the Chat task's `accepts_images` from `GET /settings/providers` (fetched once per open). When it's `false` and a figure is attached, it shows a warning before sending, with a link to Settings.

## Constitution Check

- **III. Provider-agnostic AI:** strengthened. One factory chooses the vendor for every task, and Bedrock is one more branch in it.
- **II. Human stays the editor of record:** nothing here edits the researcher's work. A rebuild only re-embeds stored chunk text.
- **VI. Test the contract, not the model:** the catalog builder, error mapping, task resolution and index bookkeeping are deterministic and tested against recorded AWS shapes. Live model calls are verification, not tests.
- **VII. Simplicity and YAGNI:**
  - no AWS profiles or SSO;
  - no per-project models;
  - no cost estimates;
  - the model list is cached in memory, not stored;
  - one job type handles a new index, resuming one, and switching back.

## Project Structure

```
apps/api/
  pyproject.toml                         # langchain-aws 1.9.0; langchain-core bump
  alembic/versions/0016_bedrock_task_models_indexes.py
  app/config.py                          # BEDROCK_API_KEY, BEDROCK_REGION
  app/models/provider_settings.py        # bedrock_api_key, bedrock_region, task_models
  app/models/embedding_index.py          # EmbeddingIndex, EmbeddingIndexDocument
  app/providers/runtime.py               # ModelChoice, tasks, model_for(), catalog images flags, regions
  app/providers/llm.py                   # get_chat_model(task); Bedrock branch
  app/providers/embeddings.py            # get_embeddings(index=None); Bedrock branch
  app/providers/bedrock_catalog.py       # live list, availability, profiles, cache, error reasons
  app/providers/errors.py                # describe_failure(), redact()
  app/search/indexes.py                  # active index, adoption, naming, cut-offs
  app/ingestion/embed.py                 # write to active + building indexes
  app/ingestion/rebuild.py               # rebuild_embedding_index arq task
  app/ingestion/job.py                   # registers the rebuild task
  app/db/qdrant.py                       # per-collection ensure/delete
  app/search/meaning.py, app/agents/*/graph.py   # read the active index; pass task; describe_failure
  app/api/settings.py                    # fields, bedrock models, test, embeddings endpoints
  tests/fixtures/bedrock/                # recorded list/profile/availability shapes (redacted)
  tests/unit/test_task_models.py, test_bedrock_catalog.py, test_provider_errors.py
  tests/contract/test_settings_api.py    # extended
  tests/integration/test_embedding_rebuild.py
apps/web/
  lib/api.ts                             # types and calls
  components/settings/ProviderSettingsForm.tsx   # container
  components/settings/ConnectionsSection.tsx, ModelsSection.tsx, ModelPicker.tsx, EmbeddingsSection.tsx
  components/chat/ChatPanel.tsx          # image warning
  tests/e2e/settings-bedrock.spec.ts, settings-tasks.spec.ts, settings-embeddings.spec.ts
```

## Complexity Tracking

- **Several indexes instead of one collection.** Rebuilding in place would leave Search and Chat broken while it runs, and would force a full, billed rebuild for every switch back. One collection per model is what lets FR-010 and FR-011 hold. Collections are cheap at this scale (one researcher, tens of papers).
- **The live catalog is a second source of model metadata.** It's cached in memory only, never treated as the truth for saved choices. A saved choice is just a provider and an ID, so an outage of the list never breaks a task.

## Risks

- **Whether a Bedrock API key can make control-plane calls.** Resolved in T006: the researcher's key may make all three calls in `ap-south-1`, so there's no fallback to build.
- **The `langchain-core` bump** (1.6.5 → ≥1.6.10) touches every agent. T002 runs the full backend suite on the bump alone before any feature code.
- **Private botocore internals.** `langchain-aws` inserts its bearer-token provider into a private botocore list. A botocore upgrade could break it. The version is pinned, and T006 or a failing Test would show a break at once.
- **Structured output on non-Anthropic Bedrock models.** Some (older Llama and Mistral models) don't support tool use through Converse. Test reveals this per task (FR-008), and the failure message says so.
- **The search cut-off for a new embedding model.** This is uncalibrated until T015. Until then, a provisional value can return too few or too many passages.
