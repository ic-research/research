# Implementation Plan: Sarvam Token Factory Models

**Branch**: `016-sarvam-models` (work lands on `main`, as for earlier specs) | **Date**: 2026-12-04 | **Spec**: [spec.md](./spec.md)

## Summary

Sarvam becomes a sixth chat provider behind the existing factory, with no new dependency:
- **The client.** Token Factory speaks the OpenAI request format, so the factory builds a `ChatOpenAI` pointed at `https://api.sarvam.ai/v2`, as it already does for OpenRouter.
- **Everything else from spec 013 applies unchanged:** per-task choice, Test, the Chat image warning, failure messages and redaction. Sarvam joins those lists.
- **What's new is small:**
  - a key column;
  - a curated catalog with image flags;
  - Sarvam's own failure causes (no credits, a model not enabled for the account);
  - a note in Settings about training on sent content.

## Technical Context

**Language/Version**: Python 3.12 FastAPI with an arq worker. TypeScript on Next.js 16 and React 19.

**Primary Dependencies**: none new. `langchain-openai` 1.1.6 on `openai` 2.14.0, both already installed.
- `ChatOpenAI(base_url=…, api_key=…)` reaches any OpenAI-compatible server.
- `with_structured_output` defaults to `json_schema`, which `glm5.3-flash` honoured on 2026-12-04.
- The SDK retries 408, 409, 429 and 5xx twice with backoff (`max_retries=2`). That covers brief rate limits (FR-008), and it doesn't retry a 402.

**Storage**: migration `0022` adds a nullable `sarvam_api_key` (Text) column to `provider_settings`. It follows `0021`: the empty-category fix, uncommitted and waiting on Docker, must be committed first.

**Testing**:
- **pytest:** unit tests for the runtime, factory and error mapping; contract tests for the Settings endpoints.
- **Real Postgres** on a throwaway database for migration 0022.
- **Playwright** with a mocked API for Settings.
- **Live checks** with the researcher's key:
  - error responses (free, already done on 2026-12-04, below);
  - Test and each task on two models (billed a few rupees, and asked for first).

**Target Platform / Scale**: one researcher, local Docker Compose. Pay-as-you-go limits are about 50 requests a minute per model, well above what the current tasks send.

## What Sarvam Answers (probed on 2026-12-04, free)

Each probe went through the `openai` SDK, as the app will call it:

| Case | HTTP | SDK error | Body `code` and message |
|---|---|---|---|
| Wrong key | 403 | `PermissionDeniedError` | `invalid_api_key_error`, "Invalid or missing authentication credentials" |
| Unknown model | 404 | `NotFoundError` | `not_found_error`, "Model 'no-such-model-xyz' not found." |
| `deepseekv4-pro`, `kimi-k3.1-pro` | 400 | `BadRequestError` | `invalid_request_error`, "This model runs on Provisioned Throughput and is not enabled for your organisation. To request access, contact us: …" |
| More than one answer per request (`n=2`) | 400 | `BadRequestError` | "'n' must be at most 1." |
| Out of credits (from Sarvam's docs; can't be triggered) | 402 | `APIStatusError` (the SDK has no subclass for 402) | `insufficient_quota_error` |
| Rate limited (from the docs) | 429 | `RateLimitError` | — |

No code path in the app sets `n`; checked by grep.

## Design Decisions

1. **The client.** The `sarvam` branch in `build_chat_model` is:
   ```python
   ChatOpenAI(model=..., api_key=key, base_url=SARVAM_BASE_URL, max_retries=SARVAM_MAX_RETRIES)
   ```
   - A missing key raises the factory's usual `ValueError`, worded "… Add it in Settings."
   - The output limit (FR-012) is decided in T001's live check.
     - Find Sarvam's default output limit, and whether thinking can exhaust it on Generate's long structured answer.
     - If it can, set `max_tokens` to a generous cap that the curated models accept, as Bedrock does (16,384).
     - Also confirm that Sarvam accepts the parameter name langchain sends (`max_completion_tokens`).
   - Retries stay at the SDK's default of 2 unless the live check shows that brief 429s outlast them.

2. **The runtime** (`app/providers/runtime.py`):
   - `"sarvam"` joins `CHAT_PROVIDERS` and `NO_EMBEDDING_CHAT_PROVIDERS`, so it's never offered for embeddings.
   - `CHAT_MODEL_CATALOG["sarvam"]` lists `glm5.3-flash`, `glm5.3`, `gemma4`, `sarvam-105b`, `deepseekv4.1-flash-1017` and `qwen38-27b`.
   - Text-only: `glm5.3` and `sarvam-105b`, per Sarvam's models table. The others read images.
   - `PROVIDER_CATALOG["chat"]` gains `{"id": "sarvam", "label": "Sarvam"}` after Gemini and before Bedrock.
   - `sarvam_api_key` is threaded through `ProviderRuntime`, `_SOURCE_FIELDS`, `env_runtime`, `_env_has`, `merge_runtime` and `providers_ready`, exactly as `openrouter_api_key` is.

3. **Figures** already reach the model inline (the explainer sends `data:<type>;base64,…`). That is the only form Gemma 4 accepts, so nothing changes.

4. **Failure causes** (`app/providers/errors.py`):
   - `PROVIDER_LABELS["sarvam"] = "Sarvam"`, and `redact()` hides the Sarvam key.
   - `_cause` takes the failing provider, and for `sarvam` it tries `_sarvam_cause` first:
     - **No credits:** status 402, or body code `insufficient_quota_error`. "the Sarvam account has run out of credits. Add credits in the Sarvam dashboard, or choose another provider."
     - **Not enabled:** status 400 whose message mentions "Provisioned Throughput" or "not enabled for your organisation". "Sarvam hasn't enabled this model for your account; models like DeepSeek V4 Pro and Kimi K3.1 Pro need access arranged with Sarvam. Choose one of the listed models."
     - **Rate limited:** status 429. The shared throttling message, plus "A higher Sarvam plan raises the limit."
     - **Anything else** falls through to the shared SDK causes: 403 means the key was refused, 404 an unknown model, and timeouts, network and 5xx are handled as for the other providers.
   - Causes are matched on the status and the body's `code`, with the message only as a fallback. This holds up if Sarvam rewords its messages.

5. **The Settings API** (`app/api/settings.py`, `app/models/schemas.py`):
   - **Read:** `sarvam_api_key_set`, `sarvam_api_key_masked` and `sources.sarvam_api_key`.
   - **Create and update:** take `sarvam_api_key`, with the same blank, clear and keep rules as the other keys.
   - The invalid-provider message lists Sarvam.
   - Test needs no change: it builds through the factory, and `providers_ready` gates it.

6. **Settings UI** (`apps/web`):
   - `KeyId` gains `sarvam`, and `LABELS` gains `sarvam: "Sarvam"`.
   - The form threads its draft, saved mask and source, and readiness.
   - The Sarvam key field carries a one-line note under it: "Sarvam may train on what's sent to it unless you turn this off in your Sarvam account settings." (FR-010.) A small optional `note` prop on `KeyField` keeps the other fields unchanged.
   - The model list, image tags and the Chat warning come from the catalog the API already sends, so they need no new code.
   - **Layout:** the curated keys sit in a two-column grid, and Sarvam is the fifth. Its note takes the sixth cell, level with its input, so the row is full. On a phone, the note sits under the field. The note is the field's `aria-describedby`.

7. **Bootstrap:**
   - `SARVAM_API_KEY` goes in `config.py` and `.env.example` (blank).
   - `MODEL_PROVIDER=sarvam` becomes valid.
   - Both READMEs list Sarvam.

## Constitution Check

- **III. Provider-agnostic AI:** held. The vendor is chosen only in `app/providers/llm.py`, and agents and routes are untouched.
- **IV. Composable agents:** no graph changes.
- **II. Human stays the editor of record:** unchanged; only which model answers changes.
- **VI. Test the contract, not the model:**
  - Tests cover the runtime threading, the catalog flags, the factory's client settings, error mapping (with exceptions built like the probed responses) and the Settings contract.
  - Live calls are verification.
- **VII. Simplicity:** no new dependency, no live model list, no reasoning controls.

## Project Structure

```
apps/api/
  alembic/versions/0022_sarvam_key.py
  app/config.py                    # sarvam_api_key
  app/models/provider_settings.py  # sarvam_api_key column
  app/models/schemas.py            # read/create/update fields
  app/providers/runtime.py         # provider, catalog, key threading
  app/providers/llm.py             # sarvam branch
  app/providers/errors.py          # label, redaction, Sarvam causes
  app/api/settings.py              # fields, validation message
  tests/unit/test_provider_runtime.py, test_provider_factory.py, test_provider_errors.py
  tests/contract/test_settings_api.py
  README.md
apps/web/
  lib/api.ts
  components/settings/ConnectionsSection.tsx, ProviderSettingsForm.tsx
  tests/e2e/settingsMocks.ts, settings-sarvam.spec.ts (new), settings-tasks.spec.ts
.env.example, README.md
```

## Complexity Tracking

None. Sarvam follows OpenRouter's pattern.

## Risks

- **Structured output on each curated model.** It was checked on `glm5.3-flash` (`json_schema`) and `glm5.3` (tool calling) only. The other four are checked with Test in T001's live check (billed, a fraction of a rupee each). If one fails `json_schema`, the factory can switch that provider to `function_calling`, which langchain supports per call. The catalog would then mark nothing differently.
- **Thinking eats the output limit** (FR-012). This is settled by T001's live check on Generate, the longest structured answer.
- **Introductory prices end with 2026.** This changes no behaviour, only the bill.
- **Migration order.** `0022` depends on `0021`, so the empty-category fix must be committed first. Both need Docker for their real-Postgres checks.
