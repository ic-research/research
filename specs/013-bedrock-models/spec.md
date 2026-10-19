# Feature Specification: Amazon Bedrock Models and Per-Task Model Choice

**Feature Branch**: `013-bedrock-models`

**Created**: 2026-10-19

**Status**: Draft

**Input**: User request (2026-10-19): "I am using Bedrock APIs for machine learning load. Can you integrate Bedrock APIs as well. The settings tab will ask for which model to use and what all models the system provide? Keep the existing integrations there. The user will have the choice to choose the desired service for their workflow. For now, I am building the platform for myself. Let's make it good."

## Where things stand

- **Chat providers:** Settings offers four: OpenAI, Anthropic, OpenRouter and Gemini. Each has a fixed list of models plus a field for a custom model ID. One chat model serves every AI task:
  - **Chat:** questions about a paper, including attached figures.
  - **Article writing:** Generate and Regenerate.
  - **Evaluate:** checking an article against the notes.
  - **Extend:** continuing a passage, in the notes or the article.
- **Embeddings:** Settings offers OpenAI (Voyage is available from `.env` only). One embedding model indexes every paper's passages. Those vectors back Chat's retrieval and meaning search (spec 010).
- **Keys:** stored in Settings and shown masked, never in full. A value set in Settings wins over `.env`, and Reset returns to `.env`.
- **Switching the embedding model doesn't work today:**
  - Papers indexed with the old model keep vectors that the new model can't be compared with, so search and Chat quietly get worse.
  - A model with a different vector size makes indexing new papers fail.
  - Nothing warns about either problem.

## Clarifications

### Session 2026-10-19

- Q: How does the researcher sign in to Bedrock? → A: With a **Bedrock API key and a region**, entered in Settings like the other keys. No AWS profile, SSO or IAM access keys.
- Q: What should Bedrock handle? → A: **Chat models and embeddings.** Bedrock's chat models can serve any AI task, and Bedrock embedding models (such as Amazon Titan and Cohere Embed) can index papers. Because switching embeddings means re-indexing, it has to be a deliberate, visible action (User Story 4).
- Q: Where does the list of Bedrock models come from? → A: **Live from the researcher's AWS account**, for the chosen region. The list includes cross-region inference profiles (such as `us.anthropic.claude-…`), marks which models the account can use, and can be refreshed.
- Q (found in T006, 2026-10-19): A model not subscribed yet: unavailable, or choosable? → A: **Choosable, with a note.**
  - **What AWS reported:** in the researcher's account, AWS listed 28 models (every Anthropic model, OpenAI's newest, Cohere, TwelveLabs) as authorized and entitled, but with no agreement yet.
  - **What that means:** for serverless models sold through AWS Marketplace, the first call subscribes the account to the provider's terms, given Marketplace permissions. Anthropic may also need a one-time use-case form.
  - **Decision:** blocking them would hide every Claude model, so they stay choosable, with a note saying the first call subscribes the account.
  - **Still unavailable:** a model the region doesn't offer, the key may not call, the account isn't entitled to, or AWS couldn't subscribe the account to.
- Q: One model for everything, or a choice per task? → A: **Per task, with a default.** There's one default provider and model, and Chat, Article writing, Evaluate and Extend can each override it with any provider's model.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect Bedrock and see what it offers (Priority: P1)

In Settings, the researcher adds Bedrock: they paste a Bedrock API key and choose a region. Settings checks the connection and then lists the region's chat and embedding models: their names, their providers (Anthropic, Amazon, Meta, Mistral, Cohere and so on) and what each accepts. Models the account can't use yet are marked as such.

**Why this priority**: Nothing else in this spec works without a connection and a list to choose from. Seeing the real list is also the "what models does the system provide" half of the request.

**Independent Test**: Enter a valid Bedrock API key and a region. Settings reports that it's connected and shows that region's models, grouped into chat and embedding. Enter a wrong key: Settings says the key was refused and lists nothing. Change the region: the list changes to match.

**Acceptance Scenarios**:

1. **Given** a valid key and region, **When** the researcher saves them, **Then** Settings confirms the connection and lists the region's models, each with its name, its provider and whether it takes images.
2. **Given** a model that the region offers only through a cross-region inference profile, **When** the list is shown, **Then** the model appears under the profile ID that can actually be called, and choosing it works.
3. **Given** a model the account can't use (not offered in the region, not permitted for the key, not enabled for the account, or a failed subscription), **When** the list is shown, **Then** that model is marked unavailable with the reason AWS gives, and can't be chosen until the list is refreshed and shows it available. A model whose provider's terms the account hasn't subscribed to yet can be chosen, with a note that the first call subscribes the account (Clarifications, T006).
4. **Given** a refused or expired key, or a region without Bedrock, **When** the researcher saves or refreshes, **Then** Settings explains what went wrong (key refused, key expired, region unsupported), lists nothing, and changes no task's model.
5. **Given** a model ID the list doesn't show, **When** the researcher types it as a custom model, **Then** it's accepted, as it is for the other providers.
6. **Given** a saved key, **When** Settings is shown, **Then** the key is masked like the other keys, and the region is shown in full.

---

### User Story 2 - Pick a model for each task (Priority: P1)

Settings has a **Default** model and a row for each AI task: Chat, Article writing, Evaluate and Extend. Each task either follows the default or has its own provider and model. For example: a Bedrock Claude model drafts articles, a cheaper model answers chat questions, and the rest follow the default. Any provider with a key can serve any task.

**Why this priority**: This is how the researcher chooses "the desired service for their workflow". It's also what makes Bedrock useful alongside the existing providers rather than instead of them.

**Independent Test**: Set the default to OpenAI `gpt-4.1-mini` and Article writing to a Bedrock Claude model. Generate an article: Bedrock writes it. Ask a chat question: OpenAI answers. Clear the Article writing override: the next Generate uses the default.

**Acceptance Scenarios**:

1. **Given** a task set to follow the default, **When** that task runs, **Then** it uses the default provider and model.
2. **Given** a task with its own provider and model, **When** that task runs, **Then** it uses them, and no other task changes.
3. **Given** a provider without a key, **When** the researcher opens a task's provider choice, **Then** that provider can't be picked, with a note saying its key is missing.
4. **Given** a chosen chat model that doesn't take images, **When** the researcher attaches a figure to a Chat question, **Then** they're told before sending that the Chat model can't read images, and which model to switch to.
5. **Given** settings saved before this feature, **When** Settings is first opened after it, **Then** the existing chat provider and model become the default, every task follows it, and the AI behaves exactly as before.
6. **Given** a task's model, **When** the researcher clicks **Test** beside it, **Then** a tiny request runs and Settings reports that it works or shows the provider's error. This is the one check that the model can produce the structured answers the task needs.

---

### User Story 3 - Bedrock does the work (Priority: P1)

With a Bedrock model chosen for a task, the task works as it does with any other provider: Chat answers with citations and reads attached figures, Generate drafts, Evaluate reports, and Extend proposes a continuation.

**Why this priority**: Without this, the connection and the choice in Settings do nothing.

**Independent Test**: Choose one Bedrock chat model that takes images for every task, then run each one: ask a question with a figure attached, generate an article, evaluate it, and extend a passage in the notes and in the article. Each gives the same kind of result it gives with OpenAI.

**Acceptance Scenarios**:

1. **Given** a Bedrock model on a task, **When** the task runs, **Then** it produces the same kind of result (citations, sections, reports, suggestions) as with the other providers.
2. **Given** Bedrock throttles a request or refuses it (no access, an expired key, the model unavailable in the region), **When** the task fails, **Then** the researcher sees what happened and which model and task it concerns, in the same place the task shows errors today, and no work in progress is lost.
3. **Given** the key is changed in Settings, **When** the next task runs, **Then** it uses the new key, without restarting the app or its background worker.

---

### User Story 4 - Change the embedding model safely (Priority: P2)

The researcher switches embeddings to a Bedrock model, or between any two embedding models. Settings says what that involves: every paper must be re-indexed, how many papers and passages that is, and that the provider charges for it. On confirmation, re-indexing runs in the background with progress shown. Search and Chat keep using the old index until the new one is complete, then switch over.

**Why this priority**: It's needed for Bedrock embeddings, but Chat and Article writing deliver most of the value. Switching embeddings without this guard is already broken today.

**Independent Test**: In a project with three indexed papers, switch embeddings to Amazon Titan Text Embeddings V2. Settings asks for confirmation, naming 3 papers and their passage count. Confirm: progress runs from 0 to 3. During it, meaning search still returns results from the old index. Afterwards, results come from the new one. Switch back: if the old index is still complete, the switch is instant.

**Acceptance Scenarios**:

1. **Given** indexed papers, **When** the researcher picks a different embedding model, **Then** nothing changes until they confirm, after seeing the number of papers and passages and a note that re-indexing is billed by the provider.
2. **Given** a confirmed switch, **When** re-indexing runs, **Then** Settings shows its progress, and Search and Chat keep working on the previous index throughout.
3. **Given** re-indexing finishes, **When** the next search or chat runs, **Then** it uses the new model's index.
4. **Given** re-indexing fails part way (key refused, throttled beyond retry), **When** it stops, **Then** the previous model stays active, Settings says how far it got and why it stopped, and it can be resumed without redoing papers already done.
5. **Given** a paper added during re-indexing, **When** the switch completes, **Then** that paper is searchable under the new model, and it was searchable under the old model before the switch.
6. **Given** a switch back to a model whose index is still complete and current, **When** confirmed, **Then** it takes effect without re-indexing.
7. **Given** no papers are indexed yet, **When** the embedding model changes, **Then** it changes at once, with nothing to confirm.

---

### Edge Cases

- **The key expires** (Bedrock offers short-lived keys): the next task or list refresh says the key expired and asks for a new one. Choices already saved are kept.
- **The region changes:**
  - Task choices that point to Bedrock models the new region lacks are flagged in Settings, and those tasks fail with a clear message until changed.
  - They aren't switched silently to another model.
  - The embedding index, which belongs to the model and not the region, is unaffected.
- **A Bedrock model is retired by AWS:** it disappears from the list on refresh. A task still set to it is flagged like a model missing from the region.
- **Throttling:** brief Bedrock throttling is retried a few times before it counts as a failure, as with the other providers.
- **Text-only and reasoning models:**
  - The list shows chat models that produce text.
  - Models that only make images, video or speech aren't offered for any task.
  - Embedding models are offered only for embeddings.
- **A model can't return structured output:** some tasks need it. Test (User Story 2, scenario 6) reveals this before the task is relied on. The task's error names the model.
- **Embeddings during a re-index:**
  - Changing the embedding model again cancels the re-index in progress, and the active model stays as it was.
  - Search recalibration: meaning search's similarity cut-off was calibrated for one model (spec 010). Each embedding model keeps its own cut-off, with defaults for the offered models, so results neither flood nor vanish after a switch.
- **Reset to `.env`** clears the Bedrock key, region and task overrides like the other settings. It doesn't delete any index.
- **The key** never appears in full in any response, log or error message.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Settings MUST accept a Bedrock API key and a region, store them as other keys are stored, show the key only masked, and let it be replaced or cleared.
- **FR-002**: Settings MUST list, for the chosen region and from the researcher's own account, the Bedrock models usable as chat models and as embedding models. Each entry shows its name, its provider, the ID used to call it (an inference profile where the model needs one), whether it accepts images, whether the account can use it, and anything to know before choosing it (such as a first-call subscription). The list MUST be refreshable.
- **FR-003**: Connection problems MUST be reported specifically (refused key, expired key, unsupported region, no network), and MUST NOT change any saved choice.
- **FR-004**: There MUST be one default chat provider and model, and Chat, Article writing, Evaluate and Extend MUST each either follow it or use their own provider and model, from any provider with a key.
- **FR-005**: Each AI task MUST use the model chosen for it, and only that one. A change in Settings MUST reach the next task, in both the API and the background worker, without a restart.
- **FR-006**: Bedrock chat models MUST support everything the tasks use today: structured answers, and images in Chat for models that accept them.
- **FR-007**: The existing providers (OpenAI, Anthropic, OpenRouter, Gemini; OpenAI and Voyage embeddings) MUST keep working unchanged. Settings saved before this feature MUST become the default model, with every task following it.
- **FR-008**: Each task's model MUST be testable from Settings with a minimal request that exercises what the task needs, reporting success or the provider's error.
- **FR-009**: Changing the embedding model while papers are indexed MUST require confirmation that shows the paper and passage counts and that the provider charges for it, and MUST then re-index in the background with visible progress.
- **FR-010**: Until re-indexing completes, Search and Chat MUST keep using the previous embedding model's index. A failed re-index MUST leave the previous model active and MUST be resumable.
- **FR-011**: An index MUST belong to its embedding model, so switching back to a model whose index is complete takes effect without re-indexing. Each embedding model MUST have its own meaning-search similarity cut-off.
- **FR-012**: Failures from Bedrock MUST name the task, the provider and the model, and MUST appear where that task already shows errors. Brief throttling MUST be retried first.
- **FR-013**: The Bedrock key MUST never appear unmasked in API responses, logs or error messages.

### Key Entities

- **Provider connection**: the credentials for one provider (existing: a key; Bedrock: a key plus a region), stored in the existing settings row.
- **Model choice**: a provider plus a model ID. There's one for the default and an optional one per task: Chat, Article writing, Evaluate and Extend.
- **Bedrock model list**: the region's models as AWS reports them, with ID, name, provider, input and output kinds, and availability. It's fetched on demand and may be cached briefly. It isn't the source of truth for what's saved.
- **Embedding index**: the stored vectors for one embedding model, with its status (complete, building with progress, or failed with the reason and where it stopped) and its similarity cut-off. Exactly one index is active.

## Success Criteria *(mandatory)*

- **SC-001**: From a fresh Settings page, the researcher can connect Bedrock and run an article generation with a Bedrock model in under two minutes, without editing `.env` or restarting anything.
- **SC-002**: Every AI task (Chat with and without figures, Generate, Evaluate, Extend in the notes and in the article) completes with a Bedrock model, giving the same kind of result as with OpenAI.
- **SC-003**: With different models chosen for different tasks, every task runs on exactly the model chosen for it.
- **SC-004**: Switching the embedding model never leaves Search or Chat without a working index, and never silently mixes vectors from two models.
- **SC-005**: Existing setups keep working with no action: after the upgrade, every task uses the model that was configured before it.

## Out of Scope

- Signing in to AWS with profiles, SSO, IAM access keys or instance roles.
- Live model lists for the other providers. They keep their curated lists plus custom IDs.
- Bedrock features beyond calling models: Knowledge Bases, Agents, Guardrails, batch inference, provisioned throughput and custom or imported models. Imported models can still be entered as custom IDs.
- Cost tracking or budgets per task. The re-index confirmation states that it's billed, but doesn't estimate the price.
- Choosing a model per project or per request. Choice is per task, app-wide.
- Several accounts per provider, for example two Bedrock keys or regions at once.

## Relation to Earlier Specs

- **001 (Principle III):** vendor SDKs are still chosen in one place. That place now picks per task, and Bedrock is one more provider behind it.
- **004 / 006:** Generate, Regenerate, Evaluate and Extend are unchanged except for which model runs them.
- **002 / 010:** indexing and meaning search are unchanged except that the index belongs to an embedding model. Spec 010's similarity cut-off becomes per model (FR-011), and 0.38 stays the cut-off for `text-embedding-3-large`.
