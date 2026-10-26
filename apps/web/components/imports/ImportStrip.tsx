"use client";

import { CircleCheck, LoaderCircle, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { CancelImport } from "@/components/imports/CancelImport";
import { type ImportListItem, listImports } from "@/lib/api";
import {
  dismissImport,
  dismissedImports,
  entriesIn,
  importsToShow,
  outcomeLine,
  settled,
} from "@/lib/imports";

// While an import runs, the strip checks again this often.
const POLL_INTERVAL_MS = 2000;

const LINK =
  "inline-flex h-7 items-center rounded-md px-2 text-[0.8125rem] font-medium text-foreground underline-offset-2 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Above the library's list (specs/015-reference-manager-import, FR-009):
 * each running import with its progress, Report and Cancel, then the last
 * one's result until it's dismissed. `onProgress` is called as entries are
 * settled, so the list can show the papers as they're added. */
export function ImportStrip({ onProgress }: { onProgress: () => void }) {
  const [items, setItems] = useState<ImportListItem[]>([]);
  // Read once the page is in the browser; until then nothing is dismissed.
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [now, setNow] = useState(0);
  const seen = useRef<string>("");
  const onProgressRef = useRef(onProgress);
  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  const load = useCallback(() => {
    listImports()
      .then((next) => {
        setItems(next);
        setNow(Date.now());
        setDismissed(dismissedImports());
        // Papers were added or matched since the last look: the list too.
        const key = next
          .filter((item) => item.status !== "summarised")
          .map((item) => `${item.id}:${item.status}:${settled(item.progress)}`)
          .join(",");
        if (seen.current && key !== seen.current) onProgressRef.current();
        seen.current = key;
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  const running = items.some((item) => item.status === "running");
  useEffect(() => {
    if (!running) return;
    const interval = setInterval(load, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [running, load]);

  const shown = importsToShow(items, dismissed, now);
  if (shown.length === 0) return null;
  return (
    <div className="mb-2 mt-4 space-y-2">
      {shown.map((item) =>
        item.status === "running" ? (
          <RunningImport key={item.id} item={item} onCancelled={load} />
        ) : (
          <ImportResult
            key={item.id}
            item={item}
            onDismiss={() => setDismissed(dismissImport(item.id))}
          />
        ),
      )}
    </div>
  );
}

function RunningImport({ item, onCancelled }: { item: ImportListItem; onCancelled: () => void }) {
  const done = settled(item.progress);
  const total = entriesIn(item.progress);
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <section
      aria-label={`Importing from ${item.source_name}`}
      className="rounded-md border border-border bg-card px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="flex min-w-0 flex-1 basis-64 items-center gap-2 text-sm text-foreground">
          <LoaderCircle
            aria-hidden
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin"
          />
          <span className="min-w-0 truncate">
            Importing from <span className="font-medium">“{item.source_name}”</span>
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground" aria-live="polite">
            · {done.toLocaleString()} of {total.toLocaleString()}
          </span>
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <Link href={`/library/imports/${item.id}`} className={LINK}>
            Report
          </Link>
          <CancelImport importId={item.id} onCancelled={onCancelled} compact />
        </div>
      </div>
      <div
        role="progressbar"
        aria-label={`Importing from ${item.source_name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-2.5 h-1 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
          style={{ width: `${percent}%` }}
        />
      </div>
    </section>
  );
}

function ImportResult({ item, onDismiss }: { item: ImportListItem; onDismiss: () => void }) {
  const cancelled = item.status === "cancelled";
  return (
    <section
      aria-label={`Import from ${item.source_name}`}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md bg-muted/60 py-2.5 pl-4 pr-2"
    >
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-sm leading-relaxed text-foreground">
        {!cancelled && (
          <CircleCheck aria-hidden className="mt-[0.2rem] h-3.5 w-3.5 shrink-0 text-success" />
        )}
        <span>
          {cancelled ? "Import from " : "Imported from "}
          <span className="font-medium">“{item.source_name}”</span>
          {cancelled ? " cancelled: " : ": "}
          {outcomeLine(item.progress)}.
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <Link href={`/library/imports/${item.id}`} className={LINK}>
          View report
        </Link>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss the import from ${item.source_name}`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X aria-hidden className="h-3.5 w-3.5" />
        </button>
      </div>
    </section>
  );
}
