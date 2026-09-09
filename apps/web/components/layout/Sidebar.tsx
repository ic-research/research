"use client";

import { useState } from "react";

import { DocumentList } from "@/components/library/DocumentList";
import { UploadButton } from "@/components/library/UploadButton";

/** Global sidebar: upload action + the document library, with the currently
 * open document highlighted (DocumentList reads the URL itself). Present on
 * every page via the root layout — this is now the only place to browse or
 * upload documents; the standalone /library page redirects here. */
export function Sidebar() {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <aside className="flex w-72 shrink-0 flex-col gap-6 overflow-y-auto border-r border-sidebar-border bg-sidebar px-4 py-5 text-sidebar-foreground">
      <UploadButton onUploaded={() => setRefreshKey((k) => k + 1)} />
      <div className="flex flex-col gap-2.5">
        <p className="px-2.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Your library
        </p>
        <DocumentList refreshKey={refreshKey} />
      </div>
    </aside>
  );
}
