import Link from "next/link";

/** Basic, global top bar — app title only. Settings lives in the sidebar. */
export function Navbar() {
  return (
    <header className="flex h-14 shrink-0 items-center border-b border-border bg-background px-4">
      <Link href="/" className="text-lg font-semibold tracking-tight text-foreground">
        Efficio Research
      </Link>
    </header>
  );
}
