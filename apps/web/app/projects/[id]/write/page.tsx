"use client";

import { useParams } from "next/navigation";

import { WriteStudio } from "@/components/studio/WriteStudio";

export default function ProjectWritePage() {
  const params = useParams<{ id: string }>();
  return <WriteStudio projectId={params.id} />;
}
