"use client";

import { Check, Folder } from "lucide-react";
import { useEffect, useState } from "react";

import { ProjectSummary, listProjects } from "@/lib/api";

/**
 * The projects to add library papers to (specs/014-paper-library, T017), for
 * a row's menu and the selection bar. A project every one of the papers is
 * already in is ticked and can't be chosen; choosing any other adds them all,
 * as they are.
 */
export function AddToProjectList({
  papersProjectIds,
  onChoose,
}: {
  /** Each paper's projects. */
  papersProjectIds: string[][];
  onChoose: (project: ProjectSummary) => void;
}) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listProjects()
      .then((all) => !cancelled && setProjects(all))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const note = "px-2.5 py-2 text-[0.8125rem] leading-relaxed text-muted-foreground";
  if (failed) return <p className={note}>Could not load your projects.</p>;
  if (projects === null) return <p className={note}>Loading projects…</p>;
  if (projects.length === 0) return <p className={note}>No projects yet.</p>;

  const inAll = (project: ProjectSummary) =>
    papersProjectIds.length > 0 && papersProjectIds.every((ids) => ids.includes(project.id));
  const firstOpen = projects.findIndex((project) => !inAll(project));

  return (
    <div>
      <p className="px-2.5 pb-1.5 pt-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        Add to project
      </p>
      <div role="menu" aria-label="Add to project">
        {projects.map((project, index) => {
          const already = inAll(project);
          return (
            <button
              key={project.id}
              type="button"
              role="menuitem"
              aria-disabled={already || undefined}
              disabled={already}
              autoFocus={index === firstOpen}
              title={already ? "Already in this project" : undefined}
              onClick={() => onChoose(project)}
              className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:cursor-default disabled:text-muted-foreground disabled:hover:bg-transparent"
            >
              <Folder aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{project.title}</span>
              {already && <Check aria-label="Already in" className="h-3.5 w-3.5 shrink-0" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
