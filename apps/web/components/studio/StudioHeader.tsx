import Link from "next/link";
import type { ReactNode } from "react";
import { BookOpen, PenLine } from "lucide-react";

export type StudioMode = "read" | "write";

const MODES: { mode: StudioMode; label: string; icon: typeof BookOpen; path: (projectId: string) => string }[] = [
  { mode: "read", label: "Read", icon: BookOpen, path: (id) => `/projects/${id}` },
  { mode: "write", label: "Write", icon: PenLine, path: (id) => `/projects/${id}/write` },
];

/**
 * The one header the Read and Write screens share, above their panels: the
 * project's name, the switch between reading and writing, and the screen's
 * own actions on the right. Write used to be a link inside the companion
 * panel, or floated over the paper when that panel was closed.
 */
export function StudioHeader({
  projectId,
  projectTitle,
  mode,
  children,
}: {
  projectId: string;
  projectTitle: string;
  mode: StudioMode;
  /** The screen's actions, right-aligned. */
  children?: ReactNode;
}) {
  return (
    <header className="flex shrink-0 items-center gap-3 print:hidden">
      <h1 className="min-w-0 truncate pl-1 text-[0.9375rem] font-semibold tracking-[-0.005em] text-foreground">
        {projectTitle}
      </h1>
      <nav
        aria-label="Studio mode"
        className="inline-flex h-8 shrink-0 items-center rounded-lg border border-border bg-muted/50 p-0.5"
      >
        {MODES.map((item) => {
          const current = item.mode === mode;
          return (
            <Link
              key={item.mode}
              href={item.path(projectId)}
              aria-current={current ? "page" : undefined}
              className={`inline-flex h-[1.625rem] items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors ${
                current
                  ? "bg-accent text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.35)]"
                  : "text-foreground/70 hover:bg-accent/50 hover:text-foreground"
              }`}
            >
              <item.icon className="h-3.5 w-3.5" aria-hidden />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">{children}</div>
    </header>
  );
}
