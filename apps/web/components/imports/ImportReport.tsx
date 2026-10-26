"use client";

import { ExternalLink, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { CancelImport } from "@/components/imports/CancelImport";
import { ShareBreakdown } from "@/components/imports/ShareBreakdown";
import { ImportError, getImport, type ImportDetail, type ImportEntry } from "@/lib/api";
import {
  arxivUrl,
  doiUrl,
  entriesIn,
  formatLabel,
  importClock,
  importTime,
  plural,
  sameDay,
  settled,
} from "@/lib/imports";

// While the import runs, the report checks again this often.
const POLL_INTERVAL_MS = 2000;
// Entries listed in a section before "Show all".
const ROWS_SHOWN = 100;

const STATUS_LABELS: Record<ImportDetail["status"], string> = {
  summarised: "Never started",
  running: "Running",
  finished: "Finished",
  cancelled: "Cancelled",
};

/** An import's report (specs/015-reference-manager-import, FR-010): every
 * entry with what happened to it. What wasn't imported comes first, with
 * its reason and a link to follow; then what was already in the library,
 * and what was imported, as links to the papers; then what never started. */
export function ImportReport({ importId }: { importId: string }) {
  const [detail, setDetail] = useState<ImportDetail | null>(null);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);

  const load = useCallback(() => {
    getImport(importId)
      .then((next) => {
        setDetail(next);
        setError(null);
      })
      .catch((err) =>
        setError({
          message: err instanceof Error ? err.message : "Couldn’t load this import.",
          missing: err instanceof ImportError && err.code === "not_found",
        }),
      );
  }, [importId]);

  useEffect(() => {
    load();
  }, [load]);

  const running = detail?.status === "running";
  useEffect(() => {
    if (!running) return;
    const interval = setInterval(load, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [running, load]);

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-6 pb-16">
        <header className="sticky top-0 z-10 border-b border-border bg-background pb-4 pt-6">
          <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight text-foreground">
            <Crumb href="/library">Library</Crumb>
            <Crumb href="/library/imports">Imports</Crumb>
            {detail?.source_name ?? "Import"}
          </h1>
        </header>

        <div className="max-w-2xl pt-10">
          {!detail ? (
            error ? (
              <div className="text-sm">
                <p className={error.missing ? "text-foreground" : "text-destructive"}>
                  {error.missing ? "There’s no such import." : error.message}
                </p>
                {error.missing ? (
                  <Link href="/library/imports" className={`${BUTTON} mt-3`}>
                    See your imports
                  </Link>
                ) : (
                  <button type="button" onClick={load} className={`${BUTTON} mt-3`}>
                    Try again
                  </button>
                )}
              </div>
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true">
                <LoaderCircle aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
                Loading the report…
              </p>
            )
          ) : (
            <Report detail={detail} onChanged={load} />
          )}
        </div>
      </div>
    </main>
  );
}

const BUTTON =
  "inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-sm text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Crumb({ href, children }: { href: string; children: ReactNode }) {
  return (
    <>
      <Link
        href={href}
        className="rounded-[3px] font-normal text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
      </Link>
      <span className="font-normal text-muted-foreground"> › </span>
    </>
  );
}

function Report({ detail, onChanged }: { detail: ImportDetail; onChanged: () => void }) {
  const { progress } = detail;
  const by = (outcome: ImportEntry["outcome"]) =>
    detail.entries.filter((e) => e.outcome === outcome);
  const running = detail.status === "running";
  const ended =
    detail.finished_at && detail.status !== "summarised"
      ? `${detail.status === "cancelled" ? "cancelled" : "finished"} ${
          detail.started_at && sameDay(detail.started_at, detail.finished_at)
            ? importClock(detail.finished_at)
            : importTime(detail.finished_at)
        }`
      : "";
  const when = [
    detail.started_at
      ? `started ${importTime(detail.started_at)}`
      : `read ${importTime(detail.created_at)}`,
    ended,
  ].filter(Boolean);

  return (
    <>
      <h2 className="text-balance font-serif text-2xl font-medium text-foreground">
        {plural(detail.entries.length, "entry", "entries")} from{" "}
        <span className="break-words">{detail.source_name}</span>
      </h2>
      <p className="mt-1.5 text-sm text-muted-foreground">
        <span className="text-foreground">{STATUS_LABELS[detail.status]}</span> ·{" "}
        {formatLabel(detail.format)} export · {when.join(" · ")}
      </p>

      {running && (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <p className="flex items-center gap-2 text-foreground" aria-live="polite">
            <LoaderCircle
              aria-hidden
              className="h-3.5 w-3.5 text-muted-foreground motion-safe:animate-spin"
            />
            <span className="tabular-nums">
              {settled(progress).toLocaleString()} of {entriesIn(progress).toLocaleString()} done
            </span>
          </p>
          <CancelImport importId={detail.id} onCancelled={onChanged} />
        </div>
      )}
      {detail.status === "summarised" && (
        <p className="mt-5 max-w-[60ch] text-[0.8125rem] leading-relaxed text-muted-foreground">
          This export was read, but the import was never started, so nothing was added.
        </p>
      )}

      <ShareBreakdown
        label="What happened to the entries"
        parts={[
          { key: "imported", label: "Imported", count: progress.imported, swatch: "bg-primary" },
          {
            key: "matched",
            label: "Already in your library",
            note: "Filed into the categories and given their notes, not added again.",
            count: progress.matched,
            swatch: "bg-muted-foreground/60",
          },
          {
            key: "not_imported",
            label: "Not imported",
            count: progress.not_imported,
            swatch: "bg-destructive/70",
          },
          {
            key: "not_started",
            label: "Never started",
            note: "The import was cancelled before these.",
            count: progress.not_started,
            swatch: "bg-muted-foreground/35",
          },
          {
            key: "pending",
            label: running ? "Still to come" : "Waiting to start",
            count: progress.pending,
            swatch: "bg-muted-foreground/15",
          },
        ]}
      />

      <EntrySection title="Not imported" entries={by("not_imported")} render={NotImported} />
      <EntrySection title="Already in your library" entries={by("matched")} render={PaperLink} />
      <EntrySection title="Imported" entries={by("imported")} render={PaperLink} />
      {/* Last, like what's still to come: it can be most of a long import. */}
      <EntrySection title="Never started" entries={by("not_started")} render={TitleOnly} />
      {running && <EntrySection title="Still to come" entries={by("pending")} render={TitleOnly} />}
    </>
  );
}

function EntrySection({
  title,
  entries,
  render: Row,
}: {
  title: string;
  entries: ImportEntry[];
  render: (props: { entry: ImportEntry }) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  if (entries.length === 0) return null;
  const shown = all ? entries : entries.slice(0, ROWS_SHOWN);
  return (
    <section aria-label={title} className="mt-10">
      <h3 className="flex items-baseline gap-2 text-sm font-medium text-foreground">
        {title}
        <span className="text-xs font-normal tabular-nums text-muted-foreground">
          {entries.length.toLocaleString()}
        </span>
      </h3>
      <ul className="mt-3 divide-y divide-border/70 border-y border-border/70">
        {shown.map((entry) => (
          <li key={entry.id} className="py-2.5 text-sm">
            <Row entry={entry} />
          </li>
        ))}
      </ul>
      {entries.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className={`${BUTTON} mt-3`}>
          Show all {entries.length.toLocaleString()}
        </button>
      )}
    </section>
  );
}

function entryTitle(entry: ImportEntry) {
  return (
    entry.title ?? (
      <span className="text-muted-foreground">Untitled entry {entry.position + 1}</span>
    )
  );
}

function TitleOnly({ entry }: { entry: ImportEntry }) {
  return <p className="text-foreground">{entryTitle(entry)}</p>;
}

function NotImported({ entry }: { entry: ImportEntry }) {
  const reason = entry.outcome_reason ?? entry.plan_reason;
  return (
    <>
      <p className="text-foreground">{entryTitle(entry)}</p>
      {reason && (
        <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">{reason}</p>
      )}
      {(entry.doi || entry.arxiv_id) && (
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem]">
          {entry.arxiv_id && (
            <ExternalId href={arxivUrl(entry.arxiv_id)} label={`arXiv ${entry.arxiv_id}`} />
          )}
          {entry.doi && <ExternalId href={doiUrl(entry.doi)} label={entry.doi} />}
        </p>
      )}
    </>
  );
}

/** A DOI or arXiv ID to follow and fetch the paper by hand. */
function ExternalId({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-w-0 items-center gap-1 rounded-[3px] font-mono text-[0.75rem] text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="truncate">{label}</span>
      <ExternalLink aria-hidden className="h-3 w-3 shrink-0 text-muted-foreground" />
    </a>
  );
}

function PaperLink({ entry }: { entry: ImportEntry }) {
  if (!entry.document_id) return <TitleOnly entry={entry} />;
  return (
    <Link
      href={`/library/${entry.document_id}`}
      className="rounded-[3px] text-foreground underline decoration-border underline-offset-[3px] transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {entryTitle(entry)}
    </Link>
  );
}
