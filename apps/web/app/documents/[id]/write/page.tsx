"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

import { getDocument } from "@/lib/api";

export default function LegacyWriteRedirect() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  useEffect(() => {
    getDocument(params.id)
      .then((document) => {
        router.replace(`/projects/${document.project_id}/write`);
      })
      .catch(() => {
        router.replace("/");
      });
  }, [params.id, router]);

  return <p className="p-8 text-sm text-muted-foreground">Opening studio…</p>;
}
