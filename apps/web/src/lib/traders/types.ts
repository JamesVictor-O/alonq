/**
 * Trader analytics types. Everything a page shows is derived from `Trade`s and a `PriceBook` by the pure
 * functions in stats.ts; nothing below `TraderRecord` is stored, only computed.
 */

export type Address = `0x${string}`;
export type Hash = `0x${string}`;

export type Period = "7d" | "30d" | "90d" | "all";
export const PERIODS: readonly Period[] = ["7d", "30d", "90d", "all"];
export const PERIOD_SECONDS: Record<Exclude<Period, "all">, number> = {
  "7d": 7 * 86_400,
  "30d": 30 * 86_400,
  "90d": 90 * 86_400,
};

export type Side = "buy" | "sell";

/** One swap by the trader, in USD terms. */
export interface Trade {
  tx: Hash;
  logIndex: number;
  block: number;
  /** Unix seconds. */
  time: number;
  ticker: string;
  side: Side;
  /** Stock Token amount (whole tokens). */
  qty: number;
  /** USD per token the trader actually got. */
  price: number;
  /** qty × price. */
  usd: number;
  /** Pool depth in USD when the trade happened (for liquidity impact). */
  poolLiquidityUsd: number;
  /** Pool price one block later: what a copy landing ~1.1 s after the trade would see. */
  nextBlockPrice: number;
  /**
   * Pool mid price right after the trade (no fee or slippage). The copy replay compares it with
   * nextBlockPrice; without it the execution price stands in.
   */
  midPrice?: number;
  /** The other side of the trade, when known. AMM logs don't reveal it; fixtures and OTC data can. */
  counterparty?: Address;
}

/** Sorted [unix seconds, USD price] marks per ticker. */
export type PriceBook = Record<string, ReadonlyArray<readonly [number, number]>>;

export interface TickerInfo {
  symbol: string;
  name: string;
  address?: Address;
}

/** What the source knows about a wallet. */
export interface TraderRecord {
  address: Address;
  /** X handle, only when the wallet claimed it. */
  handle?: string;
  /** Primary ENS name (reverse record, checked forward), when the wallet has one. */
  ens?: string;
  claimed: boolean;
  followers: number;
  /** getCode returned bytecode. */
  isContract: boolean;
  trades: Trade[];
}

/** A whole dataset: what the fixture generates and the indexer builds from Robinhood Chain. */
export interface Dataset {
  /** The dataset's "now": every period ends here. */
  asOf: number;
  /** Fixture data is false; indexed chain data is true. */
  live: boolean;
  chainId: number;
  tickers: TickerInfo[];
  prices: PriceBook;
  traders: TraderRecord[];
}

export interface Position {
  ticker: string;
  qty: number;
  avgCost: number;
  costBasis: number;
  price: number;
  value: number;
  unrealizedUsd: number;
  /** Share of the wallet's Stock Token holdings by value, 0–1. */
  share: number;
}

export interface ClosedPosition {
  ticker: string;
  openedAt: number;
  closedAt: number;
  costUsd: number;
  pnlUsd: number;
}

export type Style = "Day" | "Swing" | "Position";

export type FlagKind = "contract" | "high-frequency" | "same-block" | "wash";
export interface Flag {
  kind: FlagKind;
  /** Plain-language explanation shown on the profile. */
  reason: string;
}

export type FitKey = "copied" | "drawdown" | "history" | "hold" | "liquidity" | "consistency";
export interface FitPart {
  key: FitKey;
  label: string;
  /** Maximum points for this part; the weights add up to 100. */
  weight: number;
  /** 0–1. */
  score: number;
  /** weight × score. */
  points: number;
  sentence: string;
}

export interface CurvePoint {
  t: number;
  /** Leader's PnL in USD since the start of the window. */
  leader: number;
  /** The simulated copier's PnL in USD since the start of the window. */
  copier: number;
}

export interface TraderStats {
  period: Period;
  from: number;
  to: number;
  trades: number;
  /** The most money the wallet had in Stock Tokens during the window: the base for % figures. */
  capitalUsd: number;
  pnlUsd: number;
  pnlPct: number;
  copiedPnlUsd: number;
  copiedPnlPct: number;
  /** Leader trades a copier would have skipped because of the price limit. */
  copySkipped: number;
  /** Null below MIN_CLOSED_FOR_WIN_RATE closed positions. */
  winRate: number | null;
  closedPositions: number;
  /** 0–1, from the equity curve. */
  maxDrawdown: number;
  medianHoldSec: number | null;
  tradesPerWeek: number;
  avgTradeUsd: number;
  /** Total traded in the window, USD. */
  volumeUsd: number;
  tickerCount: number;
  topTickers: string[];
  /** Largest current holding's share of holdings, 0–1. Null with no holdings. */
  concentration: number | null;
  /** Average trade size as a share of pool liquidity, 0–1. */
  liquidityImpact: number | null;
  /** Share of active weeks that were profitable, 0–1. */
  consistency: number | null;
  historyDays: number;
  firstTradeAt: number | null;
  style: Style | null;
}

/** A trader as the UI sees it: the record, a display name, period stats, Copy fit and flags. */
export interface Trader {
  address: Address;
  /** Claimed @handle, else ENS name, else a generated nickname (see names.ts). */
  name: string;
  /** How `name` was chosen. */
  nameSource: "handle" | "ens" | "nickname";
  handle?: string;
  ens?: string;
  claimed: boolean;
  followers: number;
  stats: TraderStats;
  copyFit: number;
  fit: FitPart[];
  flags: Flag[];
  /** Leader PnL over the window, for the sparkline. */
  spark: number[];
}
