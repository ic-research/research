"use client";

import { Home, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { DocumentList } from "@/components/library/DocumentList";
import { UploadButton } from "@/components/library/UploadButton";

function navClass(active: boolean) {
  return `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
    active
      ? "bg-sidebar-accent font-medium text-foreground"
      : "text-sidebar-foreground hover:bg-sidebar-accent"
  }`;
}

/** Global sidebar: Home and Upload, then the library, Settings pinned at the bottom. */
export function Sidebar() {
  const [refreshKey, setRefreshKey] = useState(0);
  const pathname = usePathname();
  const homeActive = pathname === "/";
  const settingsActive = pathname === "/settings";

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-3">
        <Link href="/" aria-current={homeActive ? "page" : undefined} className={navClass(homeActive)}>
          <Home className="h-4 w-4 shrink-0 text-muted-foreground" />
          Home
        </Link>
        <UploadButton onUploaded={() => setRefreshKey((k) => k + 1)} />

        <div className="mt-4 flex flex-col gap-1">
          <p className="px-2.5 pb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Your library
          </p>
          <DocumentList refreshKey={refreshKey} />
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
