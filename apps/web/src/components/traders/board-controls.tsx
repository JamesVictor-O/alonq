"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { twMerge } from "tailwind-merge";
import { PERIODS } from "@/lib/traders/types";
import { SORTS } from "@/lib/traders/source";
import { HISTORY_OPTIONS, STYLES } from "./params";
import { captureRows } from "./flip-state";

const label = "mb-2 block text-[13px] text-muted";
const field =
  "h-11 w-full appearance-none rounded-2xl border border-hairline bg-card bg-[length:12px] bg-[right_16px_center] bg-no-repeat pl-4 pr-10 text-[14.5px] text-forest";
// A flat forest chevron for the selects (an inline SVG, no image request).
const chevron = {
  backgroundImage:
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1.5 6 6.5 11 1.5' fill='none' stroke='%230F3D2E' stroke-width='2'/%3E%3C/svg%3E\")",
};

/** Sort, period and filters. Every change goes into the URL, so a view can be shared as a link. */
export function BoardControls({ tickers, showSort = true, showFilters = true }: { tickers: string[]; showSort?: boolean; showFilters?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const set = (key: string, value: string | undefined) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    captureRows();
    startTransition(() => router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false }));
  };
  const period = params.get("period") ?? "30d";

  return (
    <div aria-busy={pending} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-4">
        <fieldset className="m-0 border-0 p-0">
          <legend className={label}>Period</legend>
          <div className="flex rounded-2xl bg-card p-1">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => set("period", p === "30d" ? undefined : p)}
                className={twMerge(
                  "h-9 min-w-14 rounded-xl px-3 text-[14px] font-medium",
                  period === p ? "bg-forest text-volt" : "text-body hover:bg-canvas",
                )}
              >
                {p === "all" ? "All" : p.toUpperCase()}
              </button>
            ))}
          </div>
        </fieldset>
        {showSort && (
          <div className="w-[200px]">
            <label htmlFor="board-sort" className={label}>
              Sort by
            </label>
            <select id="board-sort" value={params.get("sort") ?? "fit"} onChange={(e) => set("sort", e.target.value === "fit" ? undefined : e.target.value)} className={field} style={chevron}>
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {pending && <span className="pb-3 text-[13px] text-muted">Updating…</span>}
      </div>

      {showFilters && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-[150px]">
            <label htmlFor="board-ticker" className={label}>
              Stock
            </label>
            <select id="board-ticker" value={params.get("ticker") ?? ""} onChange={(e) => set("ticker", e.target.value || undefined)} className={field} style={chevron}>
              <option value="">Any</option>
              {tickers.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="w-[170px]">
            <label htmlFor="board-style" className={label}>
              Style
            </label>
            <select id="board-style" value={params.get("style") ?? ""} onChange={(e) => set("style", e.target.value || undefined)} className={field} style={chevron}>
              <option value="">Any</option>
              {STYLES.map((s) => (
                <option key={s} value={s}>
                  {s === "Day" ? "Day (hours)" : s === "Swing" ? "Swing (days)" : "Position (weeks+)"}
                </option>
              ))}
            </select>
          </div>
          <div className="w-[170px]">
            <label htmlFor="board-history" className={label}>
              History
            </label>
            <select id="board-history" value={params.get("history") ?? "0"} onChange={(e) => set("history", e.target.value === "0" ? undefined : e.target.value)} className={field} style={chevron}>
              {HISTORY_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d === 0 ? "Any length" : `${d}+ days`}
                </option>
              ))}
            </select>
          </div>
          <label className="flex h-11 cursor-pointer items-center gap-3 rounded-2xl border border-hairline bg-card px-4 text-[14.5px]">
            <input
              type="checkbox"
              checked={params.get("claimed") === "1"}
              onChange={(e) => set("claimed", e.target.checked ? "1" : undefined)}
              className="size-[18px] cursor-pointer accent-forest"
            />
            Claimed only
          </label>
        </div>
      )}
    </div>
  );
}
