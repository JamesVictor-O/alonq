import type { Address, CurvePoint, Period, Position, Style, TickerInfo, Trade, Trader } from "./types";

export type SortKey = "fit" | "copied" | "pnl" | "winrate" | "drawdown" | "followers";
export const SORTS: ReadonlyArray<{ key: SortKey; label: string }> = [
  { key: "fit", label: "Copy fit" },
  { key: "copied", label: "Copied PnL" },
  { key: "pnl", label: "PnL" },
  { key: "winrate", label: "Win rate" },
  { key: "drawdown", label: "Lowest drawdown" },
  { key: "followers", label: "Most followed" },
];

export interface ListFilters {
  ticker?: string;
  style?: Style;
  /** Days since the first trade. */
  minHistoryDays?: number;
  claimedOnly?: boolean;
}

export interface ListQuery {
  period: Period;
  sort: SortKey;
  filters?: ListFilters;
  /** Offset into the ranked list. */
  cursor?: number;
  limit?: number;
}

export interface ListResult {
  rows: Trader[];
  /** Rank of rows[0], 1-based. */
  firstRank: number;
  total: number;
  nextCursor: number | null;
}

export interface TraderProfile {
  trader: Trader;
  /** False when the address has no Stock Token trades in the dataset. */
  indexed: boolean;
  /** Newest first. */
  trades: Trade[];
  holdings: Position[];
  curve: CurvePoint[];
}

export interface TickerBoard extends ListResult {
  ticker: TickerInfo;
  price: number | null;
}

/** Where trader data comes from: the indexer (real Robinhood Chain wallets) or generated fixtures. */
export interface TraderSource {
  /** Fixture data is false: the UI labels it "Demo data". */
  readonly live: boolean;
  readonly chainId: number;
  readonly asOf: number;
  tickers(): TickerInfo[];
  list(query: ListQuery): Promise<ListResult>;
  get(address: Address, period?: Period): Promise<TraderProfile>;
  /** Traders who traded `symbol`, ranked by their PnL on it alone. Null for an unknown symbol. */
  byTicker(symbol: string, query: Omit<ListQuery, "sort">): Promise<TickerBoard | null>;
  /** Claimed handles (with or without @), names and address prefixes. */
  search(query: string): Promise<Trader[]>;
  /** Suggested starting points: top Copy fit with at least `minHistoryDays` of history. */
  suggestions(count: number, minHistoryDays: number): Promise<Trader[]>;
}
