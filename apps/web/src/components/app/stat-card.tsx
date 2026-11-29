import type { LucideIcon } from "lucide-react";
import { Triangle } from "lucide-react";
import { twMerge } from "tailwind-merge";

/** Where a value that's still loading goes: a flat block on the same line box as the text, so nothing jumps. */
const PLACEHOLDER = "inline-block h-[0.8em] rounded-md bg-[#ECEAE2] align-middle";

/**
 * The dashboard's stat card: icon tile, label, big number, optional ▲/▼ change. Server-safe.
 * value / note null: still loading (a placeholder of the same size). count: the number counts up on a first visit.
 */
export function StatCard({ icon: Icon, label, value, delta, note, count = true }: { icon: LucideIcon; label: string; value: string | null; delta?: number; note?: string | null; count?: boolean }) {
  const up = (delta ?? 0) >= 0;
  return (
    <div data-anim="card" className="min-w-0 rounded-[20px] bg-card p-5">
      <div className="mb-4 flex items-center gap-2 text-[14px] text-muted">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-canvas text-forest">
          <Icon size={18} strokeWidth={1.6} />
        </span>
        <span className="leading-tight">{label}</span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {value === null ? (
          <span key="loading" className="tabular-nums truncate text-[22px] font-semibold tracking-[-0.01em] sm:text-[26px]">
            <span aria-hidden="true" className={twMerge(PLACEHOLDER, "w-[6ch]")} />
            <span className="sr-only">Loading</span>
          </span>
        ) : (
          <span key="value" data-count={count ? "" : undefined} className="tabular-nums truncate text-[22px] font-semibold tracking-[-0.01em] sm:text-[26px]">
            {value}
          </span>
        )}
        {delta !== undefined && (
          <span className={twMerge("flex items-center gap-1 text-[13px] font-medium", up ? "text-up" : "text-down")}>
            <Triangle size={9} fill="currentColor" strokeWidth={0} className={up ? "" : "rotate-180"} />
            {Math.abs(delta).toFixed(2)}%
          </span>
        )}
      </div>
      {note === null ? (
        <p className="m-0 mt-1 text-[13px] leading-snug">
          <span aria-hidden="true" className={twMerge(PLACEHOLDER, "w-[14ch] max-w-full")} />
        </p>
      ) : (
        note && <p className="m-0 mt-1 line-clamp-2 text-[13px] leading-snug text-muted">{note}</p>
      )}
    </div>
  );
}
