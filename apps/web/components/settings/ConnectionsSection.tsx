"use client";

import { CheckCircle2, Loader2, RefreshCw, XCircle } from "lucide-react";
import { useId } from "react";

import { type BedrockList, FIELD } from "@/components/settings/ModelPicker";
import type { ConfigSource } from "@/lib/api";

export type KeyId = "openai" | "anthropic" | "openrouter" | "gemini" | "sarvam" | "bedrock";

/** What's typed for a key, and whether its saved value is to be cleared. */
export interface KeyDraft {
  value: string;
  clearing: boolean;
}

export interface SavedKey {
  masked: string | null;
  source: ConfigSource | undefined;
}

const LABELS: Record<Exclude<KeyId, "bedrock">, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  openrouter: "OpenRouter",
  gemini: "Gemini",
  sarvam: "Sarvam",
};

/**
 * The providers' keys, and Bedrock's connection: a key, a region, and
 * whether the account answered (specs/013-bedrock-models, User Story 1).
 * Sarvam's key carries a note on training (specs/016-sarvam-models, FR-010).
 */
export function ConnectionsSection({
  drafts,
  saved,
  onDraft,
  region,
  regions,
  onRegion,
  bedrock,
  bedrockSaved,
  onRefresh,
}: {
  drafts: Record<KeyId, KeyDraft>;
  saved: Record<KeyId, SavedKey>;
  onDraft: (id: KeyId, draft: KeyDraft) => void;
  region: string;
  regions: string[];
  onRegion: (region: string) => void;
  bedrock: BedrockList;
  /** The key and region in the form are the saved ones. */
  bedrockSaved: boolean;
  onRefresh: () => void;
}) {
  const regionId = useId();
  const sarvamNoteId = useId();
  const field = (id: KeyId, label: string) => (
    <KeyField
      label={label}
      saved={saved[id]}
      draft={drafts[id]}
      onDraft={(draft) => onDraft(id, draft)}
      describedBy={id === "sarvam" ? sarvamNoteId : undefined}
    />
  );

  return (
    <section aria-labelledby="keys-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="keys-heading" className="text-base font-semibold text-foreground">
          Keys
        </h2>
        <p className="text-xs text-muted-foreground">Blank keeps the current key.</p>
      </div>

      <div className="mt-5 grid gap-6 sm:grid-cols-2">
        {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((id) => (
          <div key={id}>{field(id, LABELS[id])}</div>
        ))}
        {/* Beside Sarvam's field, level with its input. */}
        <p id={sarvamNoteId} className="text-xs leading-relaxed text-muted-foreground sm:pt-7">
          Sarvam may train its models on what&rsquo;s sent to it. Turn that off in your Sarvam account settings
          before sending unpublished work.
        </p>
      </div>

      <div className="mt-6 border-t border-border pt-6">
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
          {field("bedrock", "Amazon Bedrock")}
          <div>
            <label htmlFor={regionId} className="mb-2 block text-sm text-foreground">
              Region
            </label>
            <select
              id={regionId}
              className={FIELD}
              value={region}
              onChange={(event) => onRegion(event.target.value)}
            >
              {!region && <option value="">Choose a region</option>}
              {region && !regions.includes(region) && <option value={region}>{region}</option>}
              {regions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div role="status" className="mt-3 flex min-h-[1.75rem] flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <BedrockStatus
            bedrock={bedrock}
            saved={bedrockSaved}
            hasKey={Boolean(saved.bedrock.masked || drafts.bedrock.value.trim())}
            hasRegion={Boolean(region)}
          />
          {(bedrock.status === "ready" || bedrock.status === "error") && bedrockSaved && (
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <RefreshCw className="h-3 w-3" aria-hidden />
              {bedrock.status === "error" ? "Try again" : "Refresh list"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function BedrockStatus({
  bedrock,
  saved,
  hasKey,
  hasRegion,
}: {
  bedrock: BedrockList;
  saved: boolean;
  hasKey: boolean;
  hasRegion: boolean;
}) {
  if (!hasKey || !hasRegion) {
    return (
      <p className="text-muted-foreground">
        Paste a Bedrock API key and choose its region to use your account&rsquo;s models.
      </p>
    );
  }
  if (!saved) {
    return <p className="text-muted-foreground">Save to connect with this key and region.</p>;
  }
  if (bedrock.status === "loading") {
    return (
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Connecting…
      </p>
    );
  }
  if (bedrock.status === "ready") {
    return (
      <p className="flex items-center gap-1.5 text-success">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        <span>
          Connected ·{" "}
          <span className="tabular-nums">
            {bedrock.chat.length} chat and {bedrock.embedding.length} embedding models
          </span>{" "}
          in {bedrock.region}
        </span>
      </p>
    );
  }
  if (bedrock.status === "error") {
    return (
      <p className="flex items-start gap-1.5 text-destructive">
        <XCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
        {bedrock.message}
      </p>
    );
  }
  return null;
}

function KeyField({
  label,
  saved,
  draft,
  onDraft,
  describedBy,
}: {
  label: string;
  saved: SavedKey;
  draft: KeyDraft;
  onDraft: (draft: KeyDraft) => void;
  describedBy?: string;
}) {
  const id = useId();
  const sourceLabel = saved.source === "user" ? "saved" : saved.source === "env" ? "environment" : null;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm text-foreground">
          {label}
        </label>
        <span className="text-xs text-muted-foreground">
          {draft.clearing
            ? "Will use environment"
            : saved.masked
              ? `${saved.masked}${sourceLabel ? ` · ${sourceLabel}` : ""}`
              : "Not set"}
        </span>
      </div>
      <input
        id={id}
        type="password"
        autoComplete="off"
        className={FIELD}
        aria-describedby={describedBy}
        value={draft.value}
        onChange={(event) => onDraft({ value: event.target.value, clearing: false })}
        placeholder={draft.clearing ? "Clears on save" : "New key"}
      />
      {saved.source === "user" && !draft.clearing && (
        <button
          type="button"
          onClick={() => onDraft({ value: "", clearing: true })}
          className="mt-1.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Clear saved key
        </button>
      )}
    </div>
  );
}
