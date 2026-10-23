"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

/** Old links to a paper open its library screen (specs/014-paper-library, T012). */
export default function LegacyDocumentRedirect() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  useEffect(() => {
    router.replace(`/library/${params.id}`);
  }, [params.id, router]);

  return <p className="p-8 text-sm text-muted-foreground">Opening paper…</p>;
}
