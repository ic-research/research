"use client";

import { Suspense, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";

import { getDocument } from "@/lib/api";

/**
 * A paper's own screen, outside any project (specs/014-paper-library, T012).
 * Until it's built, this opens the paper in its first project, at the page
 * asked for, so links can already point here.
 */
export default function PaperPage() {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Opening paper…</p>}>
      <PaperRedirect />
    </Suspense>
  );
}

function PaperRedirect() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    getDocument(params.id)
      .then((document) => {
        const project = document.project_ids[0];
        if (!project) {
          router.replace("/");
          return;
        }
        const query = new URLSearchParams({ paper: document.id });
        for (const key of ["page", "section"]) {
          const value = search.get(key);
          if (value) query.set(key, value);
        }
        router.replace(`/projects/${project}?${query}`);
      })
      .catch(() => router.replace("/"));
  }, [params.id, router, search]);

  return <p className="p-8 text-sm text-muted-foreground">Opening paper…</p>;
}
