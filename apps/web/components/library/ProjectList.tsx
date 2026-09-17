"use client";

import { Folder } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { ProjectMenu } from "@/components/library/ProjectMenu";
import { ProjectSummary, listProjects } from "@/lib/api";

const POLL_INTERVAL_MS = 2000;

export function ProjectList({ refreshKey }: { refreshKey?: number }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const next = await listProjects();
        if (cancelled) return;
        setProjects(next);
        setError(null);
      } catch {
        if (!cancelled) setError("Could not load your projects. Retrying...");
      }
    }

    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [refreshKey]);

  if (error) return <p className="px-2.5 text-xs text-destructive">{error}</p>;

  if (projects.length === 0) {
    return (
      <p className="px-2.5 text-xs leading-relaxed text-muted-foreground">
        No projects yet. Use New project to add one.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-1">
      {projects.map((project) => {
        const isActive = pathname === `/projects/${project.id}` || pathname.startsWith(`/projects/${project.id}/`);

        return (
          <li key={project.id} className="group flex items-center gap-0.5">
            <Link
              href={`/projects/${project.id}`}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
                isActive
                  ? "bg-sidebar-accent font-medium text-foreground"
                  : "text-sidebar-foreground hover:bg-sidebar-accent"
              }`}
            >
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{project.title}</span>
            </Link>
            <ProjectMenu
              projectId={project.id}
              title={project.title}
              onRenamed={(title) =>
                setProjects((prev) => prev.map((item) => (item.id === project.id ? { ...item, title } : item)))
              }
              onDeleted={() => {
                setProjects((prev) => prev.filter((item) => item.id !== project.id));
                if (pathname.startsWith(`/projects/${project.id}`)) router.push("/");
              }}
            />
          </li>
        );
      })}
    </ul>
  );
}
