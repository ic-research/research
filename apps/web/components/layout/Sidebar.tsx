"use client";

import { FolderPlus, Home, Library, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

import { ProjectList } from "@/components/library/ProjectList";
import { createProject } from "@/lib/api";

function navClass(active: boolean) {
  return `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
    active
      ? "bg-sidebar-accent font-medium text-foreground"
      : "text-sidebar-foreground hover:bg-sidebar-accent"
  }`;
}

/** Global sidebar: Home, Library and New project, then projects, Settings pinned at the bottom. */
export function Sidebar() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const homeActive = pathname === "/";
  const libraryActive = pathname === "/library" || pathname.startsWith("/library/");
  const settingsActive = pathname === "/settings";

  async function handleNewProject() {
    setCreating(true);
    try {
      const project = await createProject();
      setRefreshKey((k) => k + 1);
      router.push(`/projects/${project.id}`);
    } finally {
      setCreating(false);
    }
  }

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-3">
        <Link href="/" aria-current={homeActive ? "page" : undefined} className={navClass(homeActive)}>
          <Home className="h-4 w-4 shrink-0 text-muted-foreground" />
          Home
        </Link>
        <Link
          href="/library"
          aria-current={libraryActive ? "page" : undefined}
          className={navClass(libraryActive)}
        >
          <Library className="h-4 w-4 shrink-0 text-muted-foreground" />
          Library
        </Link>
        <button
          type="button"
          onClick={() => void handleNewProject()}
          disabled={creating}
          className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent disabled:opacity-50"
        >
          <FolderPlus className="h-4 w-4 shrink-0 text-muted-foreground" />
          {creating ? "Creating…" : "New project"}
        </button>

        <div className="mt-4 flex flex-col gap-1">
          <p className="px-2.5 pb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Your projects
          </p>
          <ProjectList refreshKey={refreshKey} />
        </div>
      </div>
      <div className="shrink-0 border-t border-sidebar-border px-2 py-2">
        <Link
          href="/settings"
          aria-current={settingsActive ? "page" : undefined}
          className={navClass(settingsActive)}
        >
          <Settings className="h-4 w-4 shrink-0 text-muted-foreground" />
          Settings
        </Link>
      </div>
    </aside>
  );
}
