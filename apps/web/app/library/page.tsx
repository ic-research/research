import { Suspense } from "react";

import { LibraryView } from "@/components/library/LibraryView";

/** Every paper the researcher has added, outside any project
 * (specs/014-paper-library, User Stories 1 and 3). The chosen category is
 * in the URL, read with useSearchParams, hence the Suspense boundary. */
export default function LibraryPage() {
  return (
    <Suspense>
      <LibraryView />
    </Suspense>
  );
}
