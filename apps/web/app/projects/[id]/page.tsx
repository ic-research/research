"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";

import { ResearchWorkspace } from "@/components/research/ResearchWorkspace";

export default function ProjectResearchPage() {
  const params = useParams<{ id: string }>();
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Opening project…</p>}>
      <ResearchWorkspace projectId={params.id} />
    </Suspense>
  );
}
