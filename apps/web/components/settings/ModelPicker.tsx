"use client";

import { AlertTriangle, Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { Popover } from "@/components/ui/Popover";
import type { BedrockModel, CatalogProvider } from "@/lib/api";

// Without a width: each field says its own.
const FIELD_BASE =
  "rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring";
export const FIELD = `w-full ${FIELD_BASE}`;

const CUSTOM = "__custom__";

/** A provider and a model, and whether it reads images (null: unknown). */
export interface Choice {
  provider: string;
  model: string;
  accepts_images: boolean | null;
}

/** The region's Bedrock models, as far as they've been fetched. */
export type BedrockList =
  | { status: "off" }
  | { status: "loading" }
  | { status: "ready"; region: string; chat: BedrockModel[]; embedding: BedrockModel[] }
  | { status: "error"; message: string };

/**
 * A provider, then a model from it: the curated list (or a custom ID) for
 * the providers that have one, and the account's own list for Bedrock
 * (specs/013-bedrock-models, FR-002). Providers without a key can't be
 * picked (scenario 2.3).
 */
export function ModelPicker({
  label,
  value,
  catalog,
  ready,
  bedrock,
  onChange,
}: {
  /** Names the controls, e.g. "Article writing". */
  label: string;
  value: Choice;
  catalog: CatalogProvider[];
  ready: Record<string, boolean>;
  bedrock: BedrockList;
  onChange: (choice: Choice) => void;
}) {
  const providerId = useId();
  const providers = catalog.some((item) => item.id === value.provider)
    ? catalog
    : [...catalog, { id: value.provider, label: value.provider, models: [] }];
  const current = providers.find((item) => item.id === value.provider);

  function pickProvider(id: string) {
    const next = providers.find((item) => item.id === id);
    if (next?.live) {
      const first =
        bedrock.status === "ready"
          ? bedrock.chat.find((entry) => entry.available !== false)
          : undefined;
      onChange({
        provider: id,
        model: first?.id ?? "",
        accepts_images: first?.accepts_images ?? null,
      });
      return;
    }
    const first = next?.models[0];
    onChange({ provider: id, model: first?.id ?? "", accepts_images: first?.images ?? null });
  }

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
      <label htmlFor={providerId} className="sr-only">
        {label} provider
      </label>
      <select
        id={providerId}
        className={`${FIELD_BASE} w-[11rem] flex-none`}
        value={value.provider}
        onChange={(event) => pickProvider(event.target.value)}
      >
        {providers.map((provider) => (
          <option
            key={provider.id}
            value={provider.id}
            disabled={!ready[provider.id] && provider.id !== value.provider}
          >
            {provider.label}
            {!ready[provider.id] && provider.id !== value.provider ? " (add a key)" : ""}
          </option>
        ))}
      </select>
      <div className="min-w-[13rem] flex-1">
        {current?.live ? (
          <BedrockModelField label={label} value={value} bedrock={bedrock} onChange={onChange} />
        ) : (
          // Keyed by provider: a provider switch starts from its listed model.
          <CuratedModelField
            key={value.provider}
            label={label}
            value={value}
            models={current?.models ?? []}
            onChange={onChange}
          />
        )}
      </div>
    </div>
  );
}

function CuratedModelField({
  label,
  value,
  models,
  onChange,
}: {
  label: string;
  value: Choice;
  models: CatalogProvider["models"];
  onChange: (choice: Choice) => void;
}) {
  const listed = models.some((model) => model.id === value.model);
  const [chose, setChose] = useState(false);
  // Custom when the researcher asked for it, or the saved ID isn't listed.
  const custom = chose || !listed;

  return (
    <div className="space-y-2">
      <select
        aria-label={`${label} model`}
        className={FIELD}
        value={custom ? CUSTOM : value.model}
        onChange={(event) => {
          if (event.target.value === CUSTOM) {
            setChose(true);
            return;
          }
          const model = models.find((item) => item.id === event.target.value);
          setChose(false);
          onChange({ ...value, model: event.target.value, accepts_images: model?.images ?? null });
        }}
      >
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label}
          </option>
        ))}
        <option value={CUSTOM}>Custom model ID…</option>
      </select>
      {custom && (
        <input
          className={FIELD}
          value={value.model}
          onChange={(event) => onChange({ ...value, model: event.target.value, accepts_images: null })}
          placeholder="Model ID"
          aria-label={`${label} custom model ID`}
          spellCheck={false}
        />
      )}
    </div>
  );
}

function BedrockModelField({
  label,
  value,
  bedrock,
  onChange,
}: {
  label: string;
  value: Choice;
  bedrock: BedrockList;
  onChange: (choice: Choice) => void;
}) {
  const [typing, setTyping] = useState(false);
  const entries = bedrock.status === "ready" ? bedrock.chat : [];
  const selected = entries.find((entry) => entry.id === value.model);

  if (bedrock.status !== "ready" || typing) {
    return (
      <div className="space-y-1.5">
        <input
          className={FIELD}
          value={value.model}
          onChange={(event) => onChange({ ...value, model: event.target.value, accepts_images: null })}
          placeholder="Model or inference profile ID"
          aria-label={`${label} Bedrock model ID`}
          spellCheck={false}
        />
        <p className="text-xs text-muted-foreground">
          {bedrock.status === "ready" ? (
            <button
              type="button"
              onClick={() => setTyping(false)}
              className="underline-offset-2 hover:text-foreground hover:underline"
            >
              Choose from {bedrock.region}&rsquo;s models instead
            </button>
          ) : bedrock.status === "loading" ? (
            "Loading this region's models…"
          ) : (
            "Connect Bedrock under Keys to choose from your account's models."
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <BedrockListbox
        label={label}
        entries={entries}
        selectedId={value.model}
        selected={selected}
        onPick={(entry) => onChange({ ...value, model: entry.id, accepts_images: entry.accepts_images })}
        onCustom={() => setTyping(true)}
      />
      {value.model && !selected && (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          {bedrock.region} doesn&rsquo;t list this model. It may have been retired, or be a custom
          ID.
        </p>
      )}
      {selected?.note && <p className="text-xs leading-relaxed text-muted-foreground">{selected.note}</p>}
    </div>
  );
}

export function BedrockListbox({
  label,
  entries,
  selectedId,
  selected,
  onPick,
  onCustom,
}: {
  label: string;
  entries: BedrockModel[];
  selectedId: string;
  selected: BedrockModel | undefined;
  onPick: (entry: BedrockModel) => void;
  onCustom: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const optionId = (entry: BedrockModel) => `${baseId}-${entry.id.replace(/[^a-zA-Z0-9-]/g, "_")}`;

  const matches = useMemo(() => filterEntries(entries, query), [entries, query]);
  const groups = useMemo(() => {
    const byMaker = new Map<string, BedrockModel[]>();
    for (const entry of matches) {
      byMaker.set(entry.provider, [...(byMaker.get(entry.provider) ?? []), entry]);
    }
    return [...byMaker.entries()];
  }, [matches]);
  const choosable = matches.filter((entry) => entry.available !== false);

  // The panel is measured hidden before it's placed, so autoFocus can't work.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Keep the highlighted option in view as the keys move it.
  useEffect(() => {
    if (!open || !active) return;
    const entry = entries.find((item) => item.id === active);
    if (entry) document.getElementById(optionId(entry))?.scrollIntoView({ block: "nearest" });
    // optionId is derived from baseId, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open, entries]);

  function highlightFirst(found: BedrockModel[]) {
    const usable = found.filter((entry) => entry.available !== false);
    setActive(usable.some((entry) => entry.id === selectedId) ? selectedId : (usable[0]?.id ?? null));
  }

  function openPanel() {
    highlightFirst(entries);
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery("");
  }

  function pick(entry: BedrockModel) {
    if (entry.available === false) return;
    onPick(entry);
    close();
    triggerRef.current?.focus();
  }

  function move(step: number) {
    if (choosable.length === 0) return;
    const index = choosable.findIndex((entry) => entry.id === active);
    const next = index < 0 ? 0 : (index + step + choosable.length) % choosable.length;
    setActive(choosable[next].id);
  }

  const activeEntry = entries.find((entry) => entry.id === active);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label} model: ${selected?.name ?? (selectedId || "none chosen")}`}
        onClick={() => (open ? close() : openPanel())}
        className={`${FIELD} flex items-center gap-2 text-left`}
      >
        <span className="min-w-0 flex-1 truncate">
          {selected ? (
            <>
              <span className="text-foreground">{selected.name}</span>
              <span className="ml-2 text-xs text-muted-foreground">{selected.id}</span>
            </>
          ) : selectedId ? (
            <span className="text-foreground">{selectedId}</span>
          ) : (
            <span className="text-muted-foreground">Choose a model</span>
          )}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <Popover open={open} onClose={close} anchorRef={triggerRef} label={`${label} models`} width={460} align="start">
        <div className="flex items-center gap-2 border-b border-border px-2 pb-2 pt-1">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            ref={searchRef}
            role="combobox"
            aria-expanded
            aria-controls={`${baseId}-list`}
            aria-activedescendant={activeEntry ? optionId(activeEntry) : undefined}
            aria-label="Search models"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              highlightFirst(filterEntries(entries, event.target.value));
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                move(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                move(-1);
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (activeEntry) pick(activeEntry);
              }
            }}
            placeholder="Search by name, maker or ID"
            className="min-w-0 flex-1 bg-transparent py-1 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            spellCheck={false}
          />
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{matches.length}</span>
        </div>
        <div
          ref={listRef}
          id={`${baseId}-list`}
          role="listbox"
          aria-label={`${label} models`}
          className="max-h-[22rem] overflow-y-auto py-1"
        >
          {groups.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">No model matches.</p>
          )}
          {groups.map(([maker, items]) => (
            <div key={maker} role="group" aria-label={maker} className="py-1">
              <p className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">{maker}</p>
              {items.map((entry) => (
                <BedrockOption
                  key={entry.id}
                  id={optionId(entry)}
                  entry={entry}
                  selected={entry.id === selectedId}
                  active={entry.id === active}
                  onHover={() => entry.available !== false && setActive(entry.id)}
                  onPick={() => pick(entry)}
                />
              ))}
            </div>
          ))}
        </div>
        <div className="border-t border-border px-1 pt-1">
          <button
            type="button"
            onClick={() => {
              close();
              onCustom();
            }}
            className="w-full rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            Enter a model or profile ID instead
          </button>
        </div>
      </Popover>
    </>
  );
}

function filterEntries(entries: BedrockModel[], query: string): BedrockModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    const text = `${entry.name} ${entry.id} ${entry.provider}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function BedrockOption({
  id,
  entry,
  selected,
  active,
  onHover,
  onPick,
}: {
  id: string;
  entry: BedrockModel;
  selected: boolean;
  active: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const unavailable = entry.available === false;
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-disabled={unavailable || undefined}
      onMouseMove={onHover}
      // mousedown, not click: keep focus in the search field.
      onMouseDown={(event) => {
        event.preventDefault();
        onPick();
      }}
      className={`mx-1 flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 ${
        unavailable ? "opacity-55" : active ? "bg-accent" : ""
      }`}
    >
      <Check
        className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${selected ? "text-primary" : "invisible"}`}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-foreground">{entry.name}</p>
        <div className="mt-0.5 flex items-center gap-2">
          <span className="min-w-0 truncate text-xs text-muted-foreground">{entry.id}</span>
          <span className="ml-auto flex shrink-0 gap-1">
            {entry.accepts_images && <Tag>Images</Tag>}
            {entry.legacy && <Tag>Legacy</Tag>}
            {entry.note && !unavailable && <Tag title={entry.note}>Subscribes on first use</Tag>}
          </span>
        </div>
        {unavailable && entry.reason && <p className="mt-0.5 text-xs text-muted-foreground">{entry.reason}</p>}
      </div>
    </div>
  );
}

function Tag({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="rounded border border-border px-1.5 py-px text-[11px] leading-4 text-muted-foreground"
    >
      {children}
    </span>
  );
}
