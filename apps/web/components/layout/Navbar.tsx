import Link from "next/link";

import { SearchBox } from "@/components/search/SearchBox";

/** Global top bar: the app title and search across every project
 * (specs/010-cross-project-search). Settings lives in the sidebar. */
export function Navbar() {
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-border bg-background px-4">
      <Link href="/" className="text-lg font-semibold tracking-tight text-foreground">
        IC Research
      </Link>
      <SearchBox />
    </header>
  );
}
