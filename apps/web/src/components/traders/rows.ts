import type { Trader } from "@/lib/traders/types";
import { shortAddress } from "@/lib/traders/names";

/** What a leaderboard row needs: a small, serializable slice of a Trader. */
export interface BoardRow {
  address: string;
  name: string;
  short: string;
  claimed: boolean;
  followers: number;
  copyFit: number;
  spark: number[];
  pnlPct: number;
  copiedPnlPct: number;
  winRate: number | null;
  maxDrawdown: number;
  medianHoldSec: number | null;
  topTickers: string[];
}

export const toRow = (t: Trader): BoardRow => ({
  address: t.address,
  name: t.name,
  short: shortAddress(t.address),
  claimed: t.claimed,
  followers: t.followers,
  copyFit: t.copyFit,
  spark: t.spark,
  pnlPct: t.stats.pnlPct,
  copiedPnlPct: t.stats.copiedPnlPct,
  winRate: t.stats.winRate,
  maxDrawdown: t.stats.maxDrawdown,
  medianHoldSec: t.stats.medianHoldSec,
  topTickers: t.stats.topTickers,
});

/** The trader's profile with the copy setup panel open. */
export const copyHref = (address: string) => `/traders/${address}?copy=1`;
export const profileHref = (address: string, period?: string) => `/traders/${address}${period && period !== "30d" ? `?period=${period}` : ""}`;
