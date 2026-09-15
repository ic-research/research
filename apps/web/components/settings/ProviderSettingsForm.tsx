"use client";

import { useEffect, useMemo, useState } from "react";

import { SegmentedControl } from "@/components/settings/SegmentedControl";
import {
  getProviderSettings,
  ProviderSettingsError,
  resetProviderSettings,
  updateProviderSettings,
  type CatalogProvider,
  type ProviderSettingsRead,
} from "@/lib/api";

const FIELD =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring";

const CUSTOM = "__custom__";

export function ProviderSettingsForm() {
  const [loaded, setLoaded] = useState<ProviderSettingsRead | null>(null);
  const [chatProvider, setChatProvider] = useState("");
  const [chatModel, setChatModel] = useState("");
  const [embeddingProvider, setEmbeddingProvider] = useState("");
  const [embeddingModel, setEmbeddingModel] = useState("");
  const [chatCustom, setChatCustom] = useState(false);
  const [embeddingCustom, setEmbeddingCustom] = useState(false);
  const [openaiKey, setOpenaiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [openrouterKey, setOpenrouterKey] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [clearOpenai, setClearOpenai] = useState(false);
  const [clearAnthropic, setClearAnthropic] = useState(false);
  const [clearOpenrouter, setClearOpenrouter] = useState(false);
  const [clearGemini, setClearGemini] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "saving" | "resetting">("loading");
  const [saved, setSaved] = useState(false);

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

  function apply(data: ProviderSettingsRead) {
    setLoaded(data);
    setChatProvider(data.chat_provider);
    setChatModel(data.chat_model_name);
    setEmbeddingProvider(data.embedding_provider);
    setEmbeddingModel(data.embedding_model_name);
    setChatCustom(!inCatalog(data.catalog.chat, data.chat_provider, data.chat_model_name));
    setEmbeddingCustom(
      !inCatalog(data.catalog.embedding, data.embedding_provider, data.embedding_model_name),
    );
    setOpenaiKey("");
    setAnthropicKey("");
    setOpenrouterKey("");
    setGeminiKey("");
    setClearOpenai(false);
    setClearAnthropic(false);
    setClearOpenrouter(false);
    setClearGemini(false);
    setSaved(false);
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

  const chatCatalog = loaded?.catalog.chat ?? [];
  const embeddingCatalog = loaded?.catalog.embedding ?? [];
  const chatModels = useMemo(
    () => listedModels(chatCatalog, chatProvider),
    [chatCatalog, chatProvider],
  );
  const embeddingModels = useMemo(
    () => listedModels(embeddingCatalog, embeddingProvider),
    [embeddingCatalog, embeddingProvider],
  );

  async function onSave(event: React.FormEvent) {
    event.preventDefault();
    if (!chatModel.trim() || !embeddingModel.trim()) {
      setError("Choose a model for both chat and retrieval.");
      return;
    }
    setStatus("saving");
    setError(null);
    setSaved(false);
    try {
      const body: Parameters<typeof updateProviderSettings>[0] = {
        chat_provider: chatProvider,
        chat_model_name: chatModel.trim(),
        embedding_provider: embeddingProvider,
        embedding_model_name: embeddingModel.trim(),
      };
      if (clearOpenai) body.openai_api_key = null;
      else if (openaiKey.trim()) body.openai_api_key = openaiKey.trim();
      if (clearAnthropic) body.anthropic_api_key = null;
      else if (anthropicKey.trim()) body.anthropic_api_key = anthropicKey.trim();
      if (clearOpenrouter) body.openrouter_api_key = null;
      else if (openrouterKey.trim()) body.openrouter_api_key = openrouterKey.trim();
      if (clearGemini) body.gemini_api_key = null;
      else if (geminiKey.trim()) body.gemini_api_key = geminiKey.trim();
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
    <form onSubmit={onSave}>
      <div className="grid gap-10 lg:grid-cols-2 lg:gap-0">
        <ModelColumn
          kicker="Chat"
          hint="Explanations, notes, articles"
          className="lg:pr-16"
          providers={ensureCurrentProvider(chatCatalog, chatProvider)}
          selectedProvider={chatProvider}
          models={chatModels}
          modelName={chatModel}
          custom={chatCustom}
          onProvider={(id) => {
            setChatProvider(id);
            const listed = listedModels(chatCatalog, id);
            if (!listed.includes(chatModel)) {
              setChatModel(listed[0] ?? chatModel);
              setChatCustom(listed.length === 0);
            } else {
              setChatCustom(false);
            }
          }}
          onSelectModel={(name) => {
            if (name === CUSTOM) {
              setChatCustom(true);
              return;
            }
            setChatCustom(false);
            setChatModel(name);
          }}
          onCustomModel={setChatModel}
        />
        <ModelColumn
          kicker="Retrieval"
          hint="Ingest and search"
          className="lg:border-l lg:border-border lg:pl-16"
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
      </div>

      <section className="mt-10 border-t border-border pt-8">
        <div className="mb-5 flex items-baseline justify-between gap-4">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Keys</h2>
          <p className="text-xs text-muted-foreground">Blank keeps the current key.</p>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <KeyField
            label="OpenAI"
            masked={loaded?.openai_api_key_masked ?? null}
            source={loaded?.sources.openai_api_key ?? null}
            value={openaiKey}
            onChange={(value) => {
              setOpenaiKey(value);
              setClearOpenai(false);
            }}
            clearing={clearOpenai}
            onClear={() => {
              setOpenaiKey("");
              setClearOpenai(true);
            }}
            showClear={loaded?.sources.openai_api_key === "user"}
          />
          <KeyField
            label="Anthropic"
            masked={loaded?.anthropic_api_key_masked ?? null}
            source={loaded?.sources.anthropic_api_key ?? null}
            value={anthropicKey}
            onChange={(value) => {
              setAnthropicKey(value);
              setClearAnthropic(false);
            }}
            clearing={clearAnthropic}
            onClear={() => {
              setAnthropicKey("");
              setClearAnthropic(true);
            }}
            showClear={loaded?.sources.anthropic_api_key === "user"}
          />
          <KeyField
            label="OpenRouter"
            masked={loaded?.openrouter_api_key_masked ?? null}
            source={loaded?.sources.openrouter_api_key ?? null}
            value={openrouterKey}
            onChange={(value) => {
              setOpenrouterKey(value);
              setClearOpenrouter(false);
            }}
            clearing={clearOpenrouter}
            onClear={() => {
              setOpenrouterKey("");
              setClearOpenrouter(true);
            }}
            showClear={loaded?.sources.openrouter_api_key === "user"}
          />
          <KeyField
            label="Gemini"
            masked={loaded?.gemini_api_key_masked ?? null}
            source={loaded?.sources.gemini_api_key ?? null}
            value={geminiKey}
            onChange={(value) => {
              setGeminiKey(value);
              setClearGemini(false);
            }}
            clearing={clearGemini}
            onClear={() => {
              setGeminiKey("");
              setClearGemini(true);
            }}
            showClear={loaded?.sources.gemini_api_key === "user"}
          />
        </div>
      </section>

      <div className="mt-8 flex flex-wrap items-center justify-end gap-3 border-t border-border pt-6">
        {error && <p className="mr-auto text-sm text-destructive">{error}</p>}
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

function ModelColumn({
  kicker,
  hint,
  note,
  className = "",
  providers,
  selectedProvider,
  models,
  modelName,
  custom,
  onProvider,
  onSelectModel,
  onCustomModel,
}: {
  kicker: string;
  hint: string;
  note?: string;
  className?: string;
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
    <section className={className}>
      <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{kicker}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>

      <div className="mt-5 space-y-4">
        <div>
          <p className="mb-2 text-xs text-muted-foreground">Provider</p>
          {providers.length === 1 ? (
            <p className="text-sm text-foreground">{providers[0].label}</p>
          ) : (
            <SegmentedControl
              ariaLabel={`${kicker} provider`}
              value={selectedProvider}
              onChange={onProvider}
              options={providers.map((provider) => ({ id: provider.id, label: provider.label }))}
            />
          )}
        </div>
        <div>
          <label className="mb-2 block text-xs text-muted-foreground" htmlFor={`model-${kicker}`}>
            Model
          </label>
          <select
            id={`model-${kicker}`}
            className={FIELD}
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
          {custom && (
            <input
              className={`${FIELD} mt-2`}
              value={modelName}
              onChange={(event) => onCustomModel(event.target.value)}
              placeholder="Model id"
              aria-label={`Custom ${kicker} model`}
            />
          )}
        </div>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
    </section>
  );
}

function KeyField({
  label,
  masked,
  source,
  value,
  onChange,
  clearing,
  onClear,
  showClear,
}: {
  label: string;
  masked: string | null;
  source: string | null;
  value: string;
  onChange: (value: string) => void;
  clearing: boolean;
  onClear: () => void;
  showClear: boolean;
}) {
  const sourceLabel = source === "user" ? "saved" : source === "env" ? "environment" : null;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <label className="text-sm text-foreground">{label}</label>
        <span className="text-xs text-muted-foreground">
          {clearing ? "Will use environment" : masked ? `${masked}${sourceLabel ? ` · ${sourceLabel}` : ""}` : "Not set"}
        </span>
      </div>
      <input
        type="password"
        autoComplete="off"
        className={FIELD}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={clearing ? "Clears on save" : "New key"}
      />
      {showClear && !clearing && (
        <button
          type="button"
          onClick={onClear}
          className="mt-1.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Clear saved key
        </button>
      )}
    </div>
  );
}
