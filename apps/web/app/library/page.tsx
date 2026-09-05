"use client";

import { useState } from "react";

import { DocumentList } from "@/components/library/DocumentList";
import { UploadButton } from "@/components/library/UploadButton";

export default function LibraryPage() {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="mb-4 text-2xl font-semibold">Your library</h1>
      <div className="mb-6">
        <UploadButton onUploaded={() => setRefreshKey((k) => k + 1)} />
      </div>
      <DocumentList refreshKey={refreshKey} />
    </main>
  );
}
