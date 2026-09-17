"use client";

import { FileText, PenLine, BookOpen, ScrollText, Folder } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ProjectMenu } from "@/components/library/ProjectMenu";
import { UploadButton } from "@/components/library/UploadButton";
import { DeskProject, DeskRead, createProject, getDesk } from "@/lib/api";

const POLL_INTERVAL_MS = 2000;

type DeskFilter = "projects" | "ready" | "notes" | "articles";

function sortForContinue(items: DeskProject[]): DeskProject[] {
  return [...items].sort((a, b) => {
    const aOpened = a.last_opened_at ? Date.parse(a.last_opened_at) : 0;
    const bOpened = b.last_opened_at ? Date.parse(b.last_opened_at) : 0;
    if (aOpened !== bOpened) return bOpened - aOpened;
    return Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

export function DeskView() {
  const [desk, setDesk] = useState<DeskRead | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<DeskFilter | null>(null);
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(() => {
    getDesk()
      .then((result) => {
        setDesk(result);
        setError(null);
      })
      .catch(() => setError("Could not load your desk."));
  }, []);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [refresh]);

  const continueItems = useMemo(() => {
    if (!desk) return [];
    let list = desk.items;
    if (filter === "ready") list = list.filter((item) => item.ready_count > 0);
    else if (filter === "notes") list = list.filter((item) => item.has_notes);
    else if (filter === "articles") list = list.filter((item) => item.has_article);
    return sortForContinue(list).slice(0, 8);
  }, [desk, filter]);

  async function handleNewProject() {
    setCreating(true);
    try {
      const project = await createProject();
      window.location.href = `/projects/${project.id}`;
    } catch {
      setError("Could not create a project.");
    } finally {
      setCreating(false);
    }
  }

  if (error && !desk) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-destructive">{error}</p>
      </main>
    );
  }

  if (!desk) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-muted-foreground">Loading your desk...</p>
      </main>
    );
  }

  if (desk.projects === 0) {
    return (
      <main className="flex h-full items-center justify-center p-8">
        <div className="max-w-sm text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-primary/10">
            <BookOpen className="h-6 w-6 text-primary" />
          </div>
          <h1 className="mb-2 text-xl font-semibold text-foreground">Your desk is empty</h1>
          <p className="mb-5 text-sm text-muted-foreground">
            Start a project, then add papers to read, take notes, and write.
          </p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => void handleNewProject()}
              disabled={creating}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {creating ? "Creating…" : "New project"}
            </button>
            <UploadButton layout="toolbar" onUploaded={refresh} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">PDF or an arXiv link, up to 100 pages / 20MB.</p>
        </div>
      </main>
    );
  }

  const stats: { key: DeskFilter; label: string; value: number; icon: typeof FileText }[] = [
    { key: "projects", label: "Projects", value: desk.projects, icon: Folder },
    { key: "ready", label: "Ready papers", value: desk.ready, icon: BookOpen },
    { key: "notes", label: "Notes", value: desk.notes_started, icon: PenLine },
    { key: "articles", label: "Articles", value: desk.articles_drafted, icon: ScrollText },
  ];

  return (
    <main className="h-full overflow-y-auto p-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-foreground">Desk</h1>
            <p className="mt-1 text-sm text-muted-foreground">Continue a project, or start one.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleNewProject()}
              disabled={creating}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent disabled:opacity-50"
            >
              {creating ? "Creating…" : "New project"}
            </button>
            <UploadButton layout="toolbar" onUploaded={refresh} />
          </div>
        </header>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((stat) => {
            const active = filter === stat.key;
            const Icon = stat.icon;
            return (
              <button
                key={stat.key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(active ? null : stat.key)}
                className={`rounded-md border px-3 py-3 text-left transition-colors ${
                  active ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-accent"
                }`}
              >
                <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" />
                  {stat.label}
                </p>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">{stat.value}</p>
              </button>
            );
          })}
        </div>

        <section className="rounded-md border border-border bg-card p-4">
          <h2 className="mb-3 text-sm font-medium text-foreground">
            {filter ? stats.find((s) => s.key === filter)?.label : "Continue"}
          </h2>
          {continueItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing in this list yet.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {continueItems.map((item) => (
                <ProjectRow key={item.id} item={item} onChanged={refresh} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

function ProjectRow({ item, onChanged }: { item: DeskProject; onChanged: () => void }) {
  const marks = [
    `${item.paper_count} paper${item.paper_count === 1 ? "" : "s"}`,
    item.has_notes ? "Notes" : null,
    item.has_article ? "Article" : null,
  ].filter(Boolean);

  return (
    <li className="flex items-center gap-0.5">
      <Link
        href={`/projects/${item.id}`}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm text-foreground transition-colors hover:bg-accent"
      >
        <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{marks.join(" · ")}</span>
      </Link>
      <ProjectMenu projectId={item.id} title={item.title} onRenamed={onChanged} onDeleted={onChanged} />
    </li>
  );
}
