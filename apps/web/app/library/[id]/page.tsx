"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";

import { PaperScreen } from "@/components/paper/PaperScreen";

/** A paper's own screen, outside any project (specs/014-paper-library,
 * User Story 4). `?page=` and `?section=` are read with useSearchParams,
 * hence the Suspense boundary. */
export default function PaperPage() {
  const params = useParams<{ id: string }>();
  return (
    <Suspense>
      <PaperScreen key={params.id} paperId={params.id} />
    </Suspense>
  );
}
