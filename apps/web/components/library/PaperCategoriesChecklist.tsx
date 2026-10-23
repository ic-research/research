"use client";

import { Check } from "lucide-react";
import { useRef, useState } from "react";

import { CategoryError, LibraryCategory, setPaperCategories } from "@/lib/api";

/**
 * A paper's categories as a checklist of the tree (specs/014-paper-library,
 * T011), from its row's ⋯ menu and, in T012, its detail panel. Each tick is
 * saved at once; a failure puts the tick back and says why.
 */
export function PaperCategoriesChecklist({
  documentId,
  categoryIds,
  categories,
  onChanged,
  autoFocus = false,
}: {
  documentId: string;
  categoryIds: string[];
  categories: LibraryCategory[];
  onChanged: (categoryIds: string[]) => void;
  /** Focus the first box, when it replaces the menu item that opened it. */
  autoFocus?: boolean;
}) {
  const [checked, setChecked] = useState(() => new Set(categoryIds));
  const [error, setError] = useState<string | null>(null);
  // The latest ticks, so two quick clicks both count before a re-render.
  const latest = useRef(checked);

  async function toggle(id: string) {
    const before = latest.current;
    const next = new Set(before);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    latest.current = next;
    setChecked(next);
    setError(null);
    try {
      const saved = await setPaperCategories(documentId, [...next]);
      onChanged(saved.category_ids);
    } catch (err) {
      latest.current = before;
      setChecked(before);
      setError(
        err instanceof CategoryError ? err.message : "Could not change this paper's categories.",
      );
    }
  }

  if (categories.length === 0) {
    return (
      <p className="px-2.5 py-2 text-[0.8125rem] leading-relaxed text-muted-foreground">
        No categories yet. Create one with the + beside Categories in the side column.
      </p>
    );
  }

  return (
    <div>
      <p className="px-2.5 pb-1.5 pt-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        Categories
      </p>
      <ul role="group" aria-label="Categories">
        {categories.map((category, index) => {
          const on = checked.has(category.id);
          return (
            <li key={category.id}>
              <button
                type="button"
                role="menuitemcheckbox"
                autoFocus={autoFocus && index === 0}
                aria-checked={on}
                onClick={() => void toggle(category.id)}
                className={`flex w-full items-center gap-2.5 rounded-[5px] py-1.5 pr-2.5 text-left text-sm text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-none ${
                  category.parent_id ? "pl-7" : "pl-2.5"
                }`}
              >
                <span
                  aria-hidden
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                    on
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-input bg-card"
                  }`}
                >
                  {on && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
                <span className="truncate">{category.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="px-2.5 pb-1 pt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
