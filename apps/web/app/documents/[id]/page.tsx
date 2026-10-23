"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

import { getDocument } from "@/lib/api";

export default function LegacyDocumentRedirect() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  useEffect(() => {
    getDocument(params.id)
      .then((document) => {
        // Its first project, until the library has its own page for it (spec 014, T012).
        const project = document.project_ids[0];
        router.replace(project ? `/projects/${project}?paper=${document.id}` : "/");
      })
      .catch(() => {
        router.replace("/");
      });
  }, [params.id, router]);

  return <p className="p-8 text-sm text-muted-foreground">Opening project…</p>;
}
