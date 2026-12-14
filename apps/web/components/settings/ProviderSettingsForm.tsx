"use client";

import { useEffect, useMemo, useState } from "react";

import {
  ConnectionsSection,
  type KeyDraft,
  type KeyId,
  type SavedKey,
} from "@/components/settings/ConnectionsSection";
import { type BedrockList, type Choice } from "@/components/settings/ModelPicker";
import { EmbeddingsSection } from "@/components/settings/EmbeddingsSection";
import { ModelsSection, TASKS } from "@/components/settings/ModelsSection";
import {
  getBedrockModels,
  getProviderSettings,
  ProviderSettingsError,
  resetProviderSettings,
  TASK_IDS,
  type ProviderSettingsRead,
  type ProviderSettingsWrite,
  type TaskId,
  updateProviderSettings,
} from "@/lib/api";

const KEY_IDS: KeyId[] = ["openai", "anthropic", "openrouter", "gemini", "sarvam", "bedrock"];
const NO_DRAFTS = Object.fromEntries(KEY_IDS.map((id) => [id, { value: "", clearing: false }])) as Record<
  KeyId,
  KeyDraft
>;
const NO_OVERRIDES = Object.fromEntries(TASK_IDS.map((id) => [id, null])) as Record<TaskId, Choice | null>;

export function ProviderSettingsForm() {
  const [loaded, setLoaded] = useState<ProviderSettingsRead | null>(null);
  const [defaultChoice, setDefaultChoice] = useState<Choice>({ provider: "", model: "", accepts_images: null });
  const [overrides, setOverrides] = useState<Record<TaskId, Choice | null>>(NO_OVERRIDES);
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
  const ready = useMemo(() => loaded?.providers_ready ?? {}, [loaded]);
  const choosable = useMemo(() => {
    const typed = (id: KeyId) => drafts[id].value.trim() !== "";
    return {
      ...ready,
      openai: Boolean(ready.openai) || typed("openai"),
      anthropic: Boolean(ready.anthropic) || typed("anthropic"),
      openrouter: Boolean(ready.openrouter) || typed("openrouter"),
      gemini: Boolean(ready.gemini) || typed("gemini"),
      sarvam: Boolean(ready.sarvam) || typed("sarvam"),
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
    sarvam: { masked: loaded?.sarvam_api_key_masked ?? null, source: loaded?.sources.sarvam_api_key },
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
    setStatus("saving");
    setError(null);
    setSaved(false);
    try {
      const body: ProviderSettingsWrite = {
        chat_provider: defaultChoice.provider,
        chat_model_name: defaultChoice.model.trim(),
        chat_model_accepts_images: defaultChoice.accepts_images,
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

      <EmbeddingsSection
        catalog={embeddingCatalog}
        ready={ready}
        bedrock={bedrock}
        providerLabels={providerLabels}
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
    return { status: "ready", region: data.region, chat: data.chat, embedding: data.embedding };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof ProviderSettingsError ? err.message : "Could not list Bedrock models.",
    };
  }
}

