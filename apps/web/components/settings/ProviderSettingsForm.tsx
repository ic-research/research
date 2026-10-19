"use client";

import { useEffect, useMemo, useState } from "react";

import {
  ConnectionsSection,
  type KeyDraft,
  type KeyId,
  type SavedKey,
} from "@/components/settings/ConnectionsSection";
import { type BedrockList, type Choice, FIELD } from "@/components/settings/ModelPicker";
import { ModelsSection, TASKS } from "@/components/settings/ModelsSection";
import { SegmentedControl } from "@/components/settings/SegmentedControl";
import {
  getBedrockModels,
  getProviderSettings,
  ProviderSettingsError,
  resetProviderSettings,
  TASK_IDS,
  type CatalogProvider,
  type ProviderSettingsRead,
  type ProviderSettingsWrite,
  type TaskId,
  updateProviderSettings,
} from "@/lib/api";

const CUSTOM = "__custom__";
const KEY_IDS: KeyId[] = ["openai", "anthropic", "openrouter", "gemini", "bedrock"];
const NO_DRAFTS = Object.fromEntries(KEY_IDS.map((id) => [id, { value: "", clearing: false }])) as Record<
  KeyId,
  KeyDraft
>;
const NO_OVERRIDES = Object.fromEntries(TASK_IDS.map((id) => [id, null])) as Record<TaskId, Choice | null>;

export function ProviderSettingsForm() {
  const [loaded, setLoaded] = useState<ProviderSettingsRead | null>(null);
  const [defaultChoice, setDefaultChoice] = useState<Choice>({ provider: "", model: "", accepts_images: null });
  const [overrides, setOverrides] = useState<Record<TaskId, Choice | null>>(NO_OVERRIDES);
  const [embeddingProvider, setEmbeddingProvider] = useState("");
  const [embeddingModel, setEmbeddingModel] = useState("");
  const [embeddingCustom, setEmbeddingCustom] = useState(false);
  const [drafts, setDrafts] = useState<Record<KeyId, KeyDraft>>(NO_DRAFTS);
  const [region, setRegion] = useState("");
  // The listing is tagged with the key and region it was fetched for.
  const [listing, setListing] = useState<{ of: string; list: BedrockList } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "saving" | "resetting">("loading");
  const [saved, setSaved] = useState(false);

  function apply(data: ProviderSettingsRead) {
    setLoaded(data);
    setDefaultChoice({
      provider: data.chat_provider,
      model: data.chat_model_name,
      accepts_images: data.default_accepts_images,
    });
    setOverrides(
      Object.fromEntries(
        TASK_IDS.map((id) => {
          const task = data.tasks?.[id];
          return [
            id,
            task && !task.follows_default
              ? { provider: task.provider, model: task.model, accepts_images: task.accepts_images }
              : null,
          ];
        }),
      ) as Record<TaskId, Choice | null>,
    );
    setEmbeddingProvider(data.embedding_provider);
    setEmbeddingModel(data.embedding_model_name);
    setEmbeddingCustom(!inCatalog(data.catalog.embedding, data.embedding_provider, data.embedding_model_name));
    setDrafts(NO_DRAFTS);
    setRegion(data.bedrock_region ?? "");
    setSaved(false);
  }

  async function load() {
    setStatus("loading");
    setError(null);
    try {
      apply(await getProviderSettings());
    } catch (err) {
      setError(err instanceof ProviderSettingsError ? err.message : "Failed to load model settings.");
    } finally {
      setStatus("idle");
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatus("loading");
      setError(null);
      try {
        const data = await getProviderSettings();
        if (!cancelled) apply(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ProviderSettingsError ? err.message : "Failed to load model settings.");
        }
      } finally {
        if (!cancelled) setStatus("idle");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const bedrockReady = Boolean(loaded?.providers_ready?.bedrock);
  // A saved key or region change lists the models again.
  const listingOf = bedrockReady ? `${loaded?.bedrock_region}|${loaded?.bedrock_api_key_masked}` : null;
  useEffect(() => {
    if (!listingOf) return;
    let cancelled = false;
    void listBedrock(false).then((list) => {
      if (!cancelled) setListing({ of: listingOf, list });
    });
    return () => {
      cancelled = true;
    };
  }, [listingOf]);

  const bedrock: BedrockList = !listingOf
    ? { status: "off" }
    : listing?.of === listingOf && !refreshing
      ? listing.list
      : { status: "loading" };

  async function refreshBedrock() {
    if (!listingOf) return;
    setRefreshing(true);
    const list = await listBedrock(true);
    setListing({ of: listingOf, list });
    setRefreshing(false);
  }

  const chatCatalog = useMemo(() => loaded?.catalog.chat ?? [], [loaded]);
  const embeddingCatalog = useMemo(() => loaded?.catalog.embedding ?? [], [loaded]);
  const embeddingModels = useMemo(
    () => listedModels(embeddingCatalog, embeddingProvider),
    [embeddingCatalog, embeddingProvider],
  );
  const ready = useMemo(() => loaded?.providers_ready ?? {}, [loaded]);
  const choosable = useMemo(() => {
    const typed = (id: KeyId) => drafts[id].value.trim() !== "";
    return {
      ...ready,
      openai: Boolean(ready.openai) || typed("openai"),
      anthropic: Boolean(ready.anthropic) || typed("anthropic"),
      openrouter: Boolean(ready.openrouter) || typed("openrouter"),
      gemini: Boolean(ready.gemini) || typed("gemini"),
      bedrock: Boolean(region) && (Boolean(loaded?.bedrock_api_key_set) || typed("bedrock")),
    };
  }, [ready, drafts, region, loaded?.bedrock_api_key_set]);
  const providerLabels = Object.fromEntries(chatCatalog.map((item) => [item.id, item.label]));
  const savedKeys: Record<KeyId, SavedKey> = {
    openai: { masked: loaded?.openai_api_key_masked ?? null, source: loaded?.sources.openai_api_key },
    anthropic: { masked: loaded?.anthropic_api_key_masked ?? null, source: loaded?.sources.anthropic_api_key },
    openrouter: {
      masked: loaded?.openrouter_api_key_masked ?? null,
      source: loaded?.sources.openrouter_api_key,
    },
    gemini: { masked: loaded?.gemini_api_key_masked ?? null, source: loaded?.sources.gemini_api_key },
    bedrock: { masked: loaded?.bedrock_api_key_masked ?? null, source: loaded?.sources.bedrock_api_key },
  };
  const bedrockSaved =
    bedrockReady && drafts.bedrock.value.trim() === "" && !drafts.bedrock.clearing && region === loaded?.bedrock_region;

  async function onSave(event: React.FormEvent) {
    event.preventDefault();
    if (!defaultChoice.model.trim()) {
      setError("Choose a default model.");
      return;
    }
    const missing = TASKS.find((task) => overrides[task.id] && !overrides[task.id]!.model.trim());
    if (missing) {
      setError(`Choose a model for ${missing.title}, or let it use the default.`);
      return;
    }
    if (!embeddingModel.trim()) {
      setError("Choose a model for retrieval.");
      return;
    }
    setStatus("saving");
    setError(null);
    setSaved(false);
    try {
      const body: ProviderSettingsWrite = {
        chat_provider: defaultChoice.provider,
        chat_model_name: defaultChoice.model.trim(),
        chat_model_accepts_images: defaultChoice.accepts_images,
        embedding_provider: embeddingProvider,
        embedding_model_name: embeddingModel.trim(),
        tasks: Object.fromEntries(
          TASK_IDS.map((id) => {
            const own = overrides[id];
            return [
              id,
              own ? { provider: own.provider, model: own.model.trim(), accepts_images: own.accepts_images } : null,
            ];
          }),
        ),
      };
      for (const id of KEY_IDS) {
        const field = `${id}_api_key` as const;
        if (drafts[id].clearing) body[field] = null;
        else if (drafts[id].value.trim()) body[field] = drafts[id].value.trim();
      }
      if (region && region !== loaded?.bedrock_region) body.bedrock_region = region;
      apply(await updateProviderSettings(body));
      setSaved(true);
    } catch (err) {
      setError(err instanceof ProviderSettingsError ? err.message : "Could not save model settings.");
    } finally {
      setStatus("idle");
    }
  }

  async function onReset() {
    if (
      !window.confirm(
        "Restore models and keys from the server environment? Anything saved here will be removed.",
      )
    ) {
      return;
    }
    setStatus("resetting");
    setError(null);
    setSaved(false);
    try {
      await resetProviderSettings();
      await load();
    } catch (err) {
      setError(err instanceof ProviderSettingsError ? err.message : "Could not reset model settings.");
      setStatus("idle");
    }
  }

  if (status === "loading" && !loaded) {
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  }

  return (
    <form onSubmit={onSave} className="space-y-12">
      <ModelsSection
        defaultChoice={defaultChoice}
        overrides={overrides}
        catalog={chatCatalog}
        ready={ready}
        choosable={choosable}
        bedrock={bedrock}
        providerLabels={providerLabels}
        onDefault={setDefaultChoice}
        onOverride={(task, choice) => setOverrides((current) => ({ ...current, [task]: choice }))}
      />

      <RetrievalSection
        providers={ensureCurrentProvider(embeddingCatalog, embeddingProvider)}
        selectedProvider={embeddingProvider}
        models={embeddingModels}
        modelName={embeddingModel}
        custom={embeddingCustom}
        note={
          embeddingProvider === "voyage"
            ? "Voyage is set from the environment. Switch to OpenAI to override."
            : undefined
        }
        onProvider={(id) => {
          setEmbeddingProvider(id);
          const listed = listedModels(embeddingCatalog, id);
          if (!listed.includes(embeddingModel)) {
            setEmbeddingModel(listed[0] ?? embeddingModel);
            setEmbeddingCustom(listed.length === 0);
          } else {
            setEmbeddingCustom(false);
          }
        }}
        onSelectModel={(name) => {
          if (name === CUSTOM) {
            setEmbeddingCustom(true);
            return;
          }
          setEmbeddingCustom(false);
          setEmbeddingModel(name);
        }}
        onCustomModel={setEmbeddingModel}
      />

      <ConnectionsSection
        drafts={drafts}
        saved={savedKeys}
        onDraft={(id, draft) => setDrafts((current) => ({ ...current, [id]: draft }))}
        region={region}
        regions={loaded?.bedrock_regions ?? []}
        onRegion={setRegion}
        bedrock={bedrock}
        bedrockSaved={bedrockSaved}
        onRefresh={() => void refreshBedrock()}
      />

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-6">
        {error && (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {error}
          </p>
        )}
        {saved && !error && <p className="mr-auto text-sm text-muted-foreground">Saved.</p>}
        {loaded?.has_user_overrides && (
          <button
            type="button"
            onClick={() => void onReset()}
            disabled={status === "saving" || status === "resetting"}
            className="rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            {status === "resetting" ? "Resetting…" : "Reset"}
          </button>
        )}
        <button
          type="submit"
          disabled={status === "saving" || status === "resetting"}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          {status === "saving" ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

/** The region's models, or why they couldn't be listed; never throws. */
async function listBedrock(refresh: boolean): Promise<BedrockList> {
  try {
    const data = await getBedrockModels(refresh);
    return { status: "ready", region: data.region, chat: data.chat, embeddingCount: data.embedding.length };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof ProviderSettingsError ? err.message : "Could not list Bedrock models.",
    };
  }
}

function inCatalog(catalog: CatalogProvider[], provider: string, name: string): boolean {
  return catalog.find((item) => item.id === provider)?.models.some((model) => model.id === name) ?? false;
}

function listedModels(catalog: CatalogProvider[], provider: string): string[] {
  return catalog.find((item) => item.id === provider)?.models.map((model) => model.id) ?? [];
}

function ensureCurrentProvider(catalog: CatalogProvider[], current: string): CatalogProvider[] {
  if (!current || catalog.some((item) => item.id === current)) return catalog;
  return [...catalog, { id: current, label: current, models: [] }];
}

/** Embeddings for indexing and search. Changing them safely is T013/T014. */
function RetrievalSection({
  note,
  providers,
  selectedProvider,
  models,
  modelName,
  custom,
  onProvider,
  onSelectModel,
  onCustomModel,
}: {
  note?: string;
  providers: CatalogProvider[];
  selectedProvider: string;
  models: string[];
  modelName: string;
  custom: boolean;
  onProvider: (id: string) => void;
  onSelectModel: (name: string) => void;
  onCustomModel: (name: string) => void;
}) {
  return (
    <section aria-labelledby="retrieval-heading">
      <h2 id="retrieval-heading" className="text-base font-semibold text-foreground">
        Retrieval
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The embedding model that indexes your papers for Chat and search.
      </p>

      <div className="mt-5 grid gap-x-8 gap-y-3 border-y border-border py-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <div>
          <h3 className="text-sm font-medium text-foreground">Embeddings</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">Indexing and search.</p>
        </div>
        <div className="space-y-3">
          {providers.length > 1 && (
            <SegmentedControl
              ariaLabel="Retrieval provider"
              value={selectedProvider}
              onChange={onProvider}
              options={providers.map((provider) => ({ id: provider.id, label: provider.label }))}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {providers.length === 1 && (
              <p className="flex h-[38px] items-center pr-2 text-sm text-foreground">{providers[0].label}</p>
            )}
            <select
              aria-label="Retrieval model"
              className={`${FIELD} min-w-[14rem] flex-1`}
              value={custom ? CUSTOM : modelName}
              onChange={(event) => onSelectModel(event.target.value)}
            >
              {models.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              <option value={CUSTOM}>Custom…</option>
            </select>
          </div>
          {custom && (
            <input
              className={FIELD}
              value={modelName}
              onChange={(event) => onCustomModel(event.target.value)}
              placeholder="Model id"
              aria-label="Custom retrieval model"
            />
          )}
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
      </div>
    </section>
  );
}
