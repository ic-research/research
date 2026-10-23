"use client";

import { Ellipsis, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent, type ReactNode } from "react";

import { useToast } from "@/components/toast/ToastProvider";
import { Modal } from "@/components/ui/Modal";
import { Popover } from "@/components/ui/Popover";
import {
  CategoryError,
  LibraryCategory,
  createCategory,
  deleteCategory,
  renameCategory,
} from "@/lib/api";
import { LibrarySelection, PAPERS_DRAG_TYPE } from "@/lib/library";

type Editing = { kind: "new"; parentId: string | null } | { kind: "rename"; id: string } | null;

function isSelected(selection: LibrarySelection, kind: LibrarySelection["kind"], id?: string) {
  return (
    selection.kind === kind &&
    (kind !== "category" || (selection.kind === "category" && selection.id === id))
  );
}

function draggedPapers(event: DragEvent): string[] | null {
  if (!event.dataTransfer.types.includes(PAPERS_DRAG_TYPE)) return null;
  try {
    const ids = JSON.parse(event.dataTransfer.getData(PAPERS_DRAG_TYPE));
    return Array.isArray(ids) ? ids : null;
  } catch {
    return null;
  }
}

/**
 * The library's side column (specs/014-paper-library, User Story 3, T011):
 * All papers, Unfiled, then the categories with their subcategories and
 * counts. Categories are created and renamed in place, and papers dragged
 * from the list are dropped onto them.
 */
export function CategoryNav({
  categories,
  total,
  unfiled,
  selection,
  onSelect,
  onChanged,
  onDropPapers,
}: {
  categories: LibraryCategory[];
  total: number;
  unfiled: number;
  selection: LibrarySelection;
  onSelect: (selection: LibrarySelection) => void;
  onChanged: () => void;
  /** Absent where nothing can be dragged to (the narrow-screen picker). */
  onDropPapers?: (category: LibraryCategory, documentIds: string[]) => void;
}) {
  const { showToast } = useToast();
  const [editing, setEditing] = useState<Editing>(null);
  const [confirmDelete, setConfirmDelete] = useState<LibraryCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const topLevel = categories.filter((category) => !category.parent_id);
  const childrenOf = (id: string) => categories.filter((category) => category.parent_id === id);

  async function saveName(name: string): Promise<string | null> {
    if (!editing) return null;
    try {
      if (editing.kind === "new") await createCategory(name, editing.parentId);
      else await renameCategory(editing.id, name);
    } catch (err) {
      return err instanceof CategoryError ? err.message : "Could not save this category.";
    }
    setEditing(null);
    onChanged();
    return null;
  }

  async function remove(category: LibraryCategory) {
    setBusy(true);
    try {
      await deleteCategory(category.id);
      setConfirmDelete(null);
      const gone = [category.id, ...childrenOf(category.id).map((child) => child.id)];
      if (selection.kind === "category" && gone.includes(selection.id)) onSelect({ kind: "all" });
      showToast(`Deleted “${category.name}”. Its papers are still in your library.`, "success");
      onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not delete this category.", "error");
    } finally {
      setBusy(false);
    }
  }

  function askToDelete(category: LibraryCategory) {
    // Only a category holding subcategories asks first, since they go too (FR-009).
    if (childrenOf(category.id).length > 0) setConfirmDelete(category);
    else void remove(category);
  }

  function renderCategory(category: LibraryCategory, depth: 0 | 1) {
    if (editing?.kind === "rename" && editing.id === category.id) {
      return (
        <NameInput
          key={category.id}
          depth={depth}
          initial={category.name}
          label={`Rename ${category.name}`}
          onSave={saveName}
          onCancel={() => setEditing(null)}
        />
      );
    }
    return (
      <CategoryItem
        key={category.id}
        category={category}
        depth={depth}
        selected={isSelected(selection, "category", category.id)}
        onSelect={() => onSelect({ kind: "category", id: category.id })}
        onRename={() => setEditing({ kind: "rename", id: category.id })}
        onNewSubcategory={
          depth === 0 ? () => setEditing({ kind: "new", parentId: category.id }) : undefined
        }
        onDelete={() => askToDelete(category)}
        onDropPapers={onDropPapers && ((ids) => onDropPapers(category, ids))}
      />
    );
  }

  return (
    <nav aria-label="Categories" className="flex flex-col gap-0.5 text-sm">
      <NavButton
        selected={isSelected(selection, "all")}
        onClick={() => onSelect({ kind: "all" })}
        count={total}
      >
        All papers
      </NavButton>
      <NavButton
        selected={isSelected(selection, "unfiled")}
        onClick={() => onSelect({ kind: "unfiled" })}
        count={unfiled}
      >
        Unfiled
      </NavButton>

      <div className="mt-5 flex items-center justify-between pb-1 pl-2.5 pr-1">
        <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Categories
        </h2>
        <button
          type="button"
          aria-label="New category"
          title="New category"
          onClick={() => setEditing({ kind: "new", parentId: null })}
          className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {topLevel.length === 0 && editing?.kind !== "new" && (
        <div className="px-2.5 py-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
          <p>Group papers into categories, and categories into subcategories.</p>
          <button
            type="button"
            onClick={() => setEditing({ kind: "new", parentId: null })}
            className="mt-2 inline-flex items-center gap-1.5 rounded-md text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FolderPlus aria-hidden className="h-3.5 w-3.5" />
            New category
          </button>
        </div>
      )}

      <ul className="flex flex-col gap-0.5">
        {topLevel.map((parent) => (
          <li key={parent.id} className="flex flex-col gap-0.5">
            {renderCategory(parent, 0)}
            {(childrenOf(parent.id).length > 0 ||
              (editing?.kind === "new" && editing.parentId === parent.id)) && (
              <ul aria-label={`${parent.name} subcategories`} className="flex flex-col gap-0.5">
                {childrenOf(parent.id).map((child) => (
                  <li key={child.id}>{renderCategory(child, 1)}</li>
                ))}
                {editing?.kind === "new" && editing.parentId === parent.id && (
                  <li>
                    <NameInput
                      depth={1}
                      initial=""
                      label={`New subcategory in ${parent.name}`}
                      onSave={saveName}
                      onCancel={() => setEditing(null)}
                    />
                  </li>
                )}
              </ul>
            )}
          </li>
        ))}
        {editing?.kind === "new" && editing.parentId === null && (
          <li>
            <NameInput
              depth={0}
              initial=""
              label="New category"
              onSave={saveName}
              onCancel={() => setEditing(null)}
            />
          </li>
        )}
      </ul>

      {confirmDelete && (
        <Modal
          kicker="Library"
          title="Delete category"
          onClose={() => !busy && setConfirmDelete(null)}
        >
          <p className="text-sm leading-relaxed text-muted-foreground">
            <span className="text-foreground">{confirmDelete.name}</span> and its{" "}
            {childrenOf(confirmDelete.id).length === 1
              ? "subcategory"
              : `${childrenOf(confirmDelete.id).length} subcategories`}{" "}
            (
            {childrenOf(confirmDelete.id)
              .map((child) => child.name)
              .join(", ")}
            ) are deleted. Their papers stay in your library and in any other categories.
          </p>
          <div className="mt-8 flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setConfirmDelete(null)}
              disabled={busy}
              className="rounded-md bg-primary/15 px-4 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-primary/25 disabled:opacity-50"
            >
              Keep
            </button>
            <button
              type="button"
              onClick={() => void remove(confirmDelete)}
              disabled={busy}
              className="rounded-md px-3 py-1.5 text-sm text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
            >
              {busy ? "Deleting…" : "Delete"}
            </button>
          </div>
        </Modal>
      )}
    </nav>
  );
}

const ITEM =
  "flex h-8 w-full min-w-0 items-center gap-2 rounded-md text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function itemTone(selected: boolean) {
  return selected
    ? "bg-accent font-medium text-foreground"
    : "text-foreground/85 hover:bg-accent/60";
}

function Count({ value }: { value: number }) {
  return (
    <span className="ml-auto shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
      {value}
    </span>
  );
}

function NavButton({
  selected,
  onClick,
  count,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  count: number;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "page" : undefined}
      data-selects
      onClick={onClick}
      className={`${ITEM} px-2.5 ${itemTone(selected)}`}
    >
      <span className="truncate">{children}</span>
      <Count value={count} />
    </button>
  );
}

function CategoryItem({
  category,
  depth,
  selected,
  onSelect,
  onRename,
  onNewSubcategory,
  onDelete,
  onDropPapers,
}: {
  category: LibraryCategory;
  depth: 0 | 1;
  selected: boolean;
  onSelect: () => void;
  onRename: () => void;
  onNewSubcategory?: () => void;
  onDelete: () => void;
  onDropPapers?: (documentIds: string[]) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);

  const dropHandlers = onDropPapers
    ? {
        onDragOver(event: DragEvent) {
          if (!event.dataTransfer.types.includes(PAPERS_DRAG_TYPE)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropping(true);
        },
        onDragLeave(event: DragEvent) {
          if (event.currentTarget.contains(event.relatedTarget as Node)) return;
          setDropping(false);
        },
        onDrop(event: DragEvent) {
          setDropping(false);
          const ids = draggedPapers(event);
          if (!ids) return;
          event.preventDefault();
          onDropPapers(ids);
        },
      }
    : {};

  return (
    <div
      data-testid="category-item"
      data-dropping={dropping || undefined}
      {...dropHandlers}
      className={`group relative flex items-center rounded-md ${
        dropping ? "bg-primary/15 ring-1 ring-inset ring-primary/60" : ""
      }`}
    >
      <button
        type="button"
        aria-current={selected ? "page" : undefined}
        data-selects
        onClick={onSelect}
        className={`${ITEM} pr-2.5 group-hover:pr-9 group-has-[:focus-visible]:pr-9 ${depth === 1 ? "pl-7" : "pl-2.5"} ${dropping ? "" : itemTone(selected)}`}
      >
        <span className="truncate">{category.name}</span>
        <span className="ml-auto shrink-0 text-xs font-normal tabular-nums text-muted-foreground transition-opacity group-hover:opacity-0 group-has-[:focus-visible]:opacity-0">
          {category.paper_count}
        </span>
      </button>
      <button
        ref={menuRef}
        type="button"
        aria-label={`Actions for ${category.name}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((open) => !open)}
        className={`absolute right-1 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-background/70 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 ${
          menuOpen ? "opacity-100" : "opacity-0"
        }`}
      >
        <Ellipsis className="h-3.5 w-3.5" />
      </button>
      <Popover
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchorRef={menuRef}
        label={`${category.name} actions`}
        width={196}
        align="start"
      >
        <div role="menu">
          <MenuItem
            icon={<Pencil className="h-3.5 w-3.5 text-muted-foreground" />}
            onClick={() => {
              setMenuOpen(false);
              onRename();
            }}
          >
            Rename
          </MenuItem>
          {onNewSubcategory && (
            <MenuItem
              icon={<FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />}
              onClick={() => {
                setMenuOpen(false);
                onNewSubcategory();
              }}
            >
              New subcategory
            </MenuItem>
          )}
          <MenuItem
            destructive
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={() => {
              setMenuOpen(false);
              onDelete();
            }}
          >
            Delete
          </MenuItem>
        </div>
      </Popover>
    </div>
  );
}

function MenuItem({
  icon,
  destructive = false,
  onClick,
  children,
}: {
  icon: ReactNode;
  destructive?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-sm focus-visible:outline-none ${
        destructive
          ? "text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive"
          : "text-foreground hover:bg-accent focus-visible:bg-accent"
      }`}
    >
      {icon}
      {children}
    </button>
  );
}

/** Creating or renaming in place: Enter or leaving the field saves, Escape
 * cancels, and an empty name cancels too. A refusal keeps the field open
 * with the reason under it. */
function NameInput({
  depth,
  initial,
  label,
  onSave,
  onCancel,
}: {
  depth: 0 | 1;
  initial: string;
  label: string;
  onSave: (name: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Refs, not state: Enter and the blur that follows can both arrive before
  // a re-render, and must not save twice.
  const done = useRef(false);
  const inFlight = useRef(false);

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (done.current || inFlight.current) return;
    const name = value.trim();
    if (!name || name === initial) {
      done.current = true;
      onCancel();
      return;
    }
    inFlight.current = true;
    setSaving(true);
    const refusal = await onSave(name);
    inFlight.current = false;
    setSaving(false);
    if (refusal) setError(refusal);
    else done.current = true;
  }

  return (
    <form onSubmit={(event) => void save(event)} className={depth === 1 ? "pl-[1.125rem]" : ""}>
      <input
        autoFocus
        aria-label={label}
        aria-invalid={error ? true : undefined}
        value={value}
        maxLength={100}
        readOnly={saving}
        placeholder={depth === 1 ? "Subcategory name" : "Category name"}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => {
          // A refusal stays on screen; leaving the field again gives up.
          if (error) {
            done.current = true;
            onCancel();
          } else void save();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            done.current = true;
            onCancel();
          }
        }}
        className="h-8 w-full rounded-md border border-ring bg-card px-2.5 text-sm text-foreground placeholder:text-muted-foreground read-only:opacity-60 focus:outline-none"
      />
      {error && (
        <p role="alert" className="px-1 pb-1 pt-1.5 text-xs leading-snug text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
