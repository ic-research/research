"use client";

import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { type BedrockList, BedrockListbox, FIELD } from "@/components/settings/ModelPicker";
import {
  type CatalogProvider,
  type EmbeddingIndexRead,
  type EmbeddingSettingsRead,
  getEmbeddingSettings,
  ProviderSettingsError,
  resumeEmbeddingBuild,
  switchEmbeddingModel,
} from "@/lib/api";

const POLL_MS = 2000;
// The build finished and its model took over.
const BUILT = "built";

type Draft = { provider: string; model: string };
type Confirming = { provider: string; model: string; papers: number; passages: number };

/**
 * The embedding model that indexes the papers, and changing it safely
 * (specs/013-bedrock-models, User Story 4): a new model is confirmed with what
 * re-indexing involves, built in the background with its progress shown, and
 * takes over only once complete. A stopped build says why and can be resumed.
 */
export function EmbeddingsSection({
  catalog,
  ready,
  bedrock,
  providerLabels,
}: {
  catalog: CatalogProvider[];
  ready: Record<string, boolean>;
  bedrock: BedrockList;
  providerLabels: Record<string, string>;
}) {
  const [state, setState] = useState<EmbeddingSettingsRead | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [switched, setSwitched] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getEmbeddingSettings()
      .then((data) => !cancelled && setState(data))
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof ProviderSettingsError ? err.message : "Could not load the embedding model.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const building = state?.building?.status === "building" ? state.building : null;
  const buildingId = building?.id ?? null;
  // Progress, while a build runs.
  useEffect(() => {
    if (!buildingId) return;
    const timer = setInterval(() => {
      void getEmbeddingSettings()
        .then((data) => {
          setState(data);
          if (!data.building && data.active.id === buildingId) setSwitched(BUILT);
        })
        .catch(() => {
          /* try again on the next tick */
        });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [buildingId]);

  if (loadError) {
    return (
      <Shell>
        <p className="text-sm text-destructive">{loadError}</p>
      </Shell>
    );
  }
  if (!state) {
    return (
      <Shell>
        <p className="text-sm text-muted-foreground">Loading…</p>
      </Shell>
    );
  }

  const name = (provider: string, model: string) => {
    const entry =
      provider === "bedrock" && bedrock.status === "ready"
        ? bedrock.embedding.find((item) => item.id === model)
        : undefined;
    return `${providerLabels[provider] ?? provider} · ${entry?.name ?? model}`;
  };
  function label(index: EmbeddingIndexRead) {
    return name(index.provider, index.model);
  }
  const stopped = state.building?.status === "failed" ? state.building : null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setSwitched(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ProviderSettingsError ? err.message : "Could not change the embedding model.");
    } finally {
      setBusy(false);
    }
  }

  const trySwitch = (provider: string, model: string, confirm = false) =>
    run(async () => {
      const result = await switchEmbeddingModel(provider, model, confirm);
      if (result.kind === "confirm") {
        setConfirming({ provider, model, papers: result.papers, passages: result.passages });
        return;
      }
      setState(result.state);
      setDraft(null);
      setConfirming(null);
      if (result.kind === "switched" && result.state.active.model === model) {
        setSwitched(`${name(provider, model)} is now in use. Nothing needed re-indexing.`);
      }
    });

  return (
    <Shell>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm text-foreground">
          <span className="text-muted-foreground">In use · </span>
          {label(state.active)}
        </p>
        <p className="text-xs tabular-nums text-muted-foreground">
          {state.papers} {state.papers === 1 ? "paper" : "papers"} · {state.passages} passages indexed
        </p>
      </div>

      {building && (
        <BuildProgress
          index={building}
          name={label(building)}
          activeName={label(state.active)}
          busy={busy}
          onStop={() => void trySwitch(state.active.provider, state.active.model)}
        />
      )}

      {stopped && !building && (
        <div className="mt-4 rounded-md border border-border px-3.5 py-3">
          <p className="flex items-start gap-1.5 text-sm text-foreground">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
            <span>
              The {label(stopped)} index stopped at{" "}
              <span className="tabular-nums">
                {stopped.documents_done} of {stopped.documents_total}
              </span>{" "}
              papers. {label(state.active)} is still in use.
            </span>
          </p>
          {stopped.error && <p className="mt-1 pl-5 text-xs leading-relaxed text-muted-foreground">{stopped.error}</p>}
          <div className="mt-2.5 pl-5">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setState(await resumeEmbeddingBuild(stopped.id));
                })
              }
              className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent disabled:opacity-50"
            >
              Resume
            </button>
          </div>
        </div>
      )}

      {confirming ? (
        <div role="group" aria-label="Confirm re-indexing" className="mt-4 rounded-md border border-border bg-muted/40 px-3.5 py-3">
          <p className="text-sm leading-relaxed text-foreground">
            Switching to {name(confirming.provider, confirming.model)} re-indexes{" "}
            <span className="tabular-nums">
              {confirming.papers} {confirming.papers === 1 ? "paper" : "papers"} ({confirming.passages} passages)
            </span>
            , which the provider bills for. Search and Chat keep using {label(state.active)} until it&rsquo;s
            done.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void trySwitch(confirming.provider, confirming.model, true)}
              className="rounded-md bg-primary px-3.5 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              Re-index {confirming.papers} {confirming.papers === 1 ? "paper" : "papers"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              Not now
            </button>
          </div>
        </div>
      ) : draft ? (
        <ModelChooser
          draft={draft}
          onDraft={setDraft}
          catalog={catalog}
          ready={ready}
          bedrock={bedrock}
          indexes={state.indexes}
          activeId={state.active.id}
          busy={busy}
          onSwitch={() => void trySwitch(draft.provider, draft.model.trim())}
          onCancel={() => setDraft(null)}
        />
      ) : (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => {
              setSwitched(null);
              setDraft({ provider: state.active.provider, model: state.active.model });
            }}
            className="rounded-md px-2.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Change model
          </button>
        </div>
      )}

      <div role="status" className="empty:hidden">
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        {switched && !error && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-success">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            {switched === BUILT ? `Re-indexed. ${label(state.active)} is now in use.` : switched}
          </p>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby="retrieval-heading">
      <h2 id="retrieval-heading" className="text-base font-semibold text-foreground">
        Retrieval
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The embedding model that indexes your papers for Chat and search. Changing it re-indexes
        every paper.
      </p>
      <div className="mt-5 border-y border-border py-5">{children}</div>
    </section>
  );
}

function BuildProgress({
  index,
  name,
  activeName,
  busy,
  onStop,
}: {
  index: EmbeddingIndexRead;
  name: string;
  activeName: string;
  busy: boolean;
  onStop: () => void;
}) {
  const total = Math.max(index.documents_total, 1);
  const percent = Math.round((index.documents_done / total) * 100);
  return (
    <div className="mt-4 rounded-md border border-border px-3.5 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm text-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden />
          Building the {name} index
        </p>
        <p className="text-xs tabular-nums text-muted-foreground">
          {index.documents_done} of {index.documents_total} papers
        </p>
      </div>
      <div
        role="progressbar"
        aria-label={`Building the ${name} index`}
        aria-valuemin={0}
        aria-valuemax={index.documents_total}
        aria-valuenow={index.documents_done}
        className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Search and Chat use {activeName} until it&rsquo;s done.</p>
        <button
          type="button"
          disabled={busy}
          onClick={onStop}
          className="rounded-md px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          Stop
        </button>
      </div>
    </div>
  );
}

function ModelChooser({
  draft,
  onDraft,
  catalog,
  ready,
  bedrock,
  indexes,
  activeId,
  busy,
  onSwitch,
  onCancel,
}: {
  draft: Draft;
  onDraft: (draft: Draft) => void;
  catalog: CatalogProvider[];
  ready: Record<string, boolean>;
  bedrock: BedrockList;
  indexes: EmbeddingIndexRead[];
  activeId: string;
  busy: boolean;
  onSwitch: () => void;
  onCancel: () => void;
}) {
  const providerId = useId();
  const modelId = useId();
  const provider = catalog.find((item) => item.id === draft.provider);
  const existing = indexes.find((index) => index.provider === draft.provider && index.model === draft.model.trim());
  const unchanged = existing?.id === activeId;
  const choices = provider?.live
    ? bedrock.status === "ready"
      ? bedrock.embedding
      : []
    : (provider?.models ?? []);

  return (
    <div className="mt-4 space-y-2.5">
      <div className="flex flex-wrap items-start gap-2">
        <label htmlFor={providerId} className="sr-only">
          Embedding provider
        </label>
        <select
          id={providerId}
          className={`${FIELD} w-[11rem] flex-none`}
          value={draft.provider}
          onChange={(event) => {
            const next = catalog.find((item) => item.id === event.target.value);
            const first = next?.live
              ? bedrock.status === "ready"
                ? bedrock.embedding.find((entry) => entry.available !== false)?.id
                : undefined
              : next?.models[0]?.id;
            onDraft({ provider: event.target.value, model: first ?? "" });
          }}
        >
          {catalog.map((item) => (
            <option key={item.id} value={item.id} disabled={!ready[item.id] && item.id !== draft.provider}>
              {item.label}
              {!ready[item.id] && item.id !== draft.provider ? " (add a key)" : ""}
            </option>
          ))}
        </select>
        <div className="min-w-[13rem] flex-1">
          {provider?.live && bedrock.status === "ready" ? (
            <BedrockListbox
              label="Embedding"
              entries={bedrock.embedding}
              selectedId={draft.model}
              selected={bedrock.embedding.find((entry) => entry.id === draft.model)}
              onPick={(entry) => onDraft({ ...draft, model: entry.id })}
              onCustom={() => onDraft({ ...draft, model: "" })}
            />
          ) : choices.length > 0 ? (
            <select
              id={modelId}
              aria-label="Embedding model"
              className={FIELD}
              value={draft.model}
              onChange={(event) => onDraft({ ...draft, model: event.target.value })}
            >
              {choices.map((model) => (
                <option key={model.id} value={model.id}>
                  {"label" in model ? model.label : model.id}
                </option>
              ))}
            </select>
          ) : (
            <input
              aria-label="Embedding model ID"
              className={FIELD}
              value={draft.model}
              onChange={(event) => onDraft({ ...draft, model: event.target.value })}
              placeholder="Model ID"
              spellCheck={false}
            />
          )}
        </div>
        <button
          type="button"
          disabled={busy || unchanged || !draft.model.trim()}
          onClick={onSwitch}
          className="h-[38px] rounded-md border border-border px-3 text-sm text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          Switch
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-[38px] rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          Cancel
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        {unchanged
          ? "This is the model in use."
          : existing?.current
            ? "Its index already holds every paper, so switching is instant."
            : "Switching re-indexes every paper with this model. You'll be asked to confirm first."}
      </p>
    </div>
  );
}
