/** A count split into parts: a bar of each part's share, then a row per
 * part with its swatch, label, note and count. The import's summary (by
 * plan) and its report (by outcome) both use it. Parts with nothing in
 * them are left out. */
export interface SharePart {
  key: string;
  label: string;
  note?: string;
  count: number;
  /** A background class: the part's colour in the bar and its swatch. */
  swatch: string;
}

export function ShareBreakdown({ parts, label }: { parts: SharePart[]; label: string }) {
  const shown = parts.filter((part) => part.count > 0);
  return (
    <>
      <div aria-hidden className="mt-7 flex h-1.5 gap-px overflow-hidden rounded-full bg-muted">
        {shown.map((part) => (
          <span
            key={part.key}
            className={`transition-[flex-grow] duration-500 ease-out ${part.swatch}`}
            style={{ flexGrow: part.count, flexBasis: 0, minWidth: 3 }}
          />
        ))}
      </div>
      <dl aria-label={label} className="mt-4 divide-y divide-border/70">
        {shown.map((part) => (
          <div key={part.key} className="flex items-start gap-3 py-2.5">
            <span
              aria-hidden
              className={`mt-[0.4rem] h-2 w-2 shrink-0 rounded-[2px] ${part.swatch}`}
            />
            <dt className="min-w-0 flex-1">
              <span className="block text-sm text-foreground">{part.label}</span>
              {part.note && (
                <span className="mt-0.5 block text-[0.8125rem] leading-relaxed text-muted-foreground">
                  {part.note}
                </span>
              )}
            </dt>
            <dd className="shrink-0 pt-px text-sm tabular-nums text-foreground">
              {part.count.toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
