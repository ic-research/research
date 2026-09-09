import { Settings } from "lucide-react";
import Link from "next/link";

/** Basic, global top bar — app title on the left, settings on the right.
 * Present on every page via the root layout. */
export function Navbar() {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-background px-4">
      <Link href="/" className="text-lg font-semibold tracking-tight text-foreground">
        Efficio Research
      </Link>
      <Link
        href="/settings"
        aria-label="Settings"
        className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Settings className="h-5 w-5" />
      </Link>
    </header>
  );
}
