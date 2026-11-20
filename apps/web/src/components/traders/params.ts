import { PERIODS, type Period, type Style } from "@/lib/traders/types";
import { SORTS, type ListFilters, type SortKey } from "@/lib/traders/source";

export type SearchParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export const STYLES: readonly Style[] = ["Day", "Swing", "Position"];
export const HISTORY_OPTIONS = [0, 30, 60, 90] as const;

export interface BoardParams {
  period: Period;
  sort: SortKey;
  filters: ListFilters;
  page: number;
}

/** Board settings live in the URL so every view can be shared. Unknown values fall back to defaults. */
export function parseBoardParams(sp: SearchParams): BoardParams {
  const period = one(sp.period);
  const sort = one(sp.sort);
  const style = one(sp.style);
  const history = Number(one(sp.history));
  const page = Number(one(sp.page));
  return {
    period: PERIODS.includes(period as Period) ? (period as Period) : "30d",
    sort: SORTS.some((s) => s.key === sort) ? (sort as SortKey) : "fit",
    filters: {
      ticker: one(sp.ticker)?.toUpperCase() || undefined,
      style: STYLES.includes(style as Style) ? (style as Style) : undefined,
      minHistoryDays: HISTORY_OPTIONS.includes(history as (typeof HISTORY_OPTIONS)[number]) && history > 0 ? history : undefined,
      claimedOnly: one(sp.claimed) === "1" || undefined,
    },
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

/** True when nothing is set: the first-time view, which shows "Start here". */
export const isDefaultView = (sp: SearchParams) => Object.keys(sp).filter((k) => sp[k] !== undefined && sp[k] !== "").length === 0;
