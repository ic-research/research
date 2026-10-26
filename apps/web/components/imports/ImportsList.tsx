"use client";

import { LoaderCircle, Upload } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { type ImportListItem, listImports } from "@/lib/api";
import { entriesIn, formatLabel, importTime, outcomeLine, plural, settled } from "@/lib/imports";

const NEW_IMPORT =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** Every import, newest first (specs/015-reference-manager-import), each
 * leading to its report. */
export function ImportsList() {
  const [items, setItems] = useState<ImportListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    listImports()
      .then((next) => {
        setItems(next);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn’t load your imports."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 pb-16">
        <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-background pb-4 pt-6">
          <h1 className="mr-auto text-xl font-semibold tracking-tight text-foreground">
            <Link
              href="/library"
              className="rounded-[3px] font-normal text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Library
            </Link>
            <span className="font-normal text-muted-foreground"> › </span>
            Imports
          </h1>
          <Link href="/library/import" className={NEW_IMPORT}>
            <Upload aria-hidden className="h-3.5 w-3.5" />
            Import from Zotero or Mendeley
          </Link>
        </header>

        <div className="max-w-3xl pt-8">
          {!items ? (
            error ? (
              <div className="text-sm">
                <p className="text-destructive">{error}</p>
                <button
                  type="button"
                  onClick={load}
                  className="mt-3 rounded-md border border-border bg-card px-3 py-1.5 text-foreground hover:bg-accent"
                >
                  Try again
                </button>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true">
                <LoaderCircle aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
                Loading your imports…
              </p>
            )
          ) : items.length === 0 ? (
            <p className="max-w-[60ch] py-8 text-sm leading-relaxed text-muted-foreground">
              Nothing imported yet. Exports from Zotero or Mendeley come in with their details,
              notes, tags and folders, and each one&rsquo;s report stays here.
            </p>
          ) : (
            <ul
              aria-label="Imports"
              className="divide-y divide-border/70 border-y border-border/70"
            >
              {items.map((item) => (
                <ImportRow key={item.id} item={item} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}

function ImportRow({ item }: { item: ImportListItem }) {
  const when = item.started_at ?? item.created_at;
  let state: string;
  if (item.status === "running") {
    state = `Running · ${settled(item.progress).toLocaleString()} of ${entriesIn(item.progress).toLocaleString()}`;
  } else if (item.status === "summarised") {
    state = "Never started: nothing was added";
  } else {
    state = `${item.status === "cancelled" ? "Cancelled" : "Finished"}: ${outcomeLine(item.progress)}`;
  }
  return (
    <li className="relative transition-colors hover:bg-accent/50">
      <Link
        href={`/library/imports/${item.id}`}
        className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-2 py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1 basis-72">
          <span className="block truncate text-sm font-medium text-foreground">
            {item.source_name}
          </span>
          <span className="mt-0.5 block text-[0.8125rem] text-muted-foreground">
            {item.status === "running" && (
              <LoaderCircle
                aria-hidden
                className="mr-1.5 inline h-3 w-3 align-[-0.1rem] motion-safe:animate-spin"
              />
            )}
            {state}
          </span>
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {plural(item.entries, "entry", "entries")} · {formatLabel(item.format)} ·{" "}
          {importTime(when)}
        </span>
      </Link>
    </li>
  );
}
