"use client";

import { useParams } from "next/navigation";

import { ImportReport } from "@/components/imports/ImportReport";

/** One import's report (specs/015-reference-manager-import, FR-010). */
export default function LibraryImportReportPage() {
  const params = useParams<{ id: string }>();
  return <ImportReport key={params.id} importId={params.id} />;
}
