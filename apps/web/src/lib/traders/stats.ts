/**
 * Trader metrics. Pure functions over trades and a price book: the fixtures and the indexer (apps/indexer)
 * all go through these, so every number on a page is reproducible from the trades.
 *
 * Conventions
 * - Average-cost accounting per ticker. A sell realizes (price − average cost) × qty. Selling more than the
 *   ledger holds (tokens that arrived by transfer, not by a swap we saw) only realizes the held part.
 * - PnL in a window = cumulative PnL (realized + unrealized at the price book's marks) at the end of the
 *   window minus the same at its start. Positions opened before the window count from their start value.
 * - Percentages use the window's capital: the largest cost basis the wallet held in Stock Tokens during the
 *   window. Wallets don't tell us their cash, so this is the money the strategy demonstrably needed.
 * - Equity for drawdown = capital + PnL since the window started, sampled along the window.
 */
import { buyPasses, guardMode, lastOpenBefore, sellPasses, weekendClosed } from "../copy/engine";
import type {
  ClosedPosition,
  CurvePoint,
  FitPart,
  Flag,
  Period,
  Position,
  PriceBook,
  Style,
  Trade,
  TraderRecord,
  TraderStats,
} from "./types";
import { PERIOD_SECONDS } from "./types";

export const HOUR = 3_600;
export const DAY = 86_400;
export const WEEK = 7 * DAY;

/** Below this many closed positions, a win rate says more about luck than skill. */
export const MIN_CLOSED_FOR_WIN_RATE = 10;
/** Bot threshold: trades in one UTC day. */
export const MAX_TRADES_PER_DAY = 150;
/** Wash trading: round trips with the same counterparty within a day, at least this many times. */
export const WASH_MIN_ROUND_TRIPS = 3;
/** Consistency earns full credit only over at least this many active weeks. */
export const MIN_WEEKS_FOR_CONSISTENCY = 4;
/** Below this much volume in a period, a wallet isn't ranked (dust; still reachable by address). */
export const MIN_RANK_VOLUME_USD = 100;

const EPS = 1e-9;
const SAMPLES = 120;

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const byTime = (a: Trade, b: Trade) => a.time - b.time || a.block - b.block || a.logIndex - b.logIndex;
export const sortTrades = (trades: readonly Trade[]) => [...trades].sort(byTime);

// ------------------------------------------------------------------------------------------- prices

/** The last mark at or before `t` (the first mark if `t` is earlier). Null when the ticker has no marks. */
export function priceAt(book: PriceBook, ticker: string, t: number): number | null {
  const marks = book[ticker];
  if (!marks || marks.length === 0) return null;
  let lo = 0;
  let hi = marks.length - 1;
  if (t < marks[0][0]) return marks[0][1];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (marks[mid][0] <= t) lo = mid;
    else hi = mid - 1;
  }
  return marks[lo][1];
}

// ------------------------------------------------------------------------------------------- ledger

interface Holding {
  qty: number;
  cost: number;
  openedAt: number;
  realizedSinceOpen: number;
  costSinceOpen: number;
}

/** Average-cost ledger: applies trades in order, keeping holdings, realized PnL and closed positions. */
export class Ledger {
  readonly holdings = new Map<string, Holding>();
  realized = 0;
  readonly closed: ClosedPosition[] = [];

  apply(t: Trade): number {
    const h = this.holdings.get(t.ticker) ?? { qty: 0, cost: 0, openedAt: t.time, realizedSinceOpen: 0, costSinceOpen: 0 };
    let realized = 0;
    if (t.side === "buy") {
      if (h.qty <= EPS) {
        h.qty = 0;
        h.cost = 0;
        h.openedAt = t.time;
        h.realizedSinceOpen = 0;
        h.costSinceOpen = 0;
      }
      h.qty += t.qty;
      h.cost += t.qty * t.price;
      h.costSinceOpen += t.qty * t.price;
    } else if (h.qty > EPS) {
      const sold = Math.min(t.qty, h.qty);
      const avg = h.cost / h.qty;
      realized = sold * (t.price - avg);
      h.qty -= sold;
      h.cost -= sold * avg;
      h.realizedSinceOpen += realized;
      if (h.qty <= EPS * Math.max(1, sold)) {
        this.closed.push({ ticker: t.ticker, openedAt: h.openedAt, closedAt: t.time, costUsd: h.costSinceOpen, pnlUsd: h.realizedSinceOpen });
        h.qty = 0;
        h.cost = 0;
      }
    }
    this.realized += realized;
    this.holdings.set(t.ticker, h);
    return realized;
  }

  costBasis(): number {
    let c = 0;
    for (const h of this.holdings.values()) c += h.cost;
    return c;
  }

  /** Realized plus unrealized at the marks for time `t`. */
  pnl(book: PriceBook, t: number): number {
    let u = 0;
    for (const [ticker, h] of this.holdings) {
      if (h.qty <= EPS) continue;
      const p = priceAt(book, ticker, t) ?? h.cost / h.qty;
      u += h.qty * p - h.cost;
    }
    return this.realized + u;
  }
}

/**
 * Walks the trades once and samples cumulative PnL at `times` (ascending). Also returns the window's
 * capital: the largest cost basis held between `from` and `to`, and the ledger at the end.
 */
export function walk(trades: readonly Trade[], book: PriceBook, from: number, to: number, times: readonly number[]) {
  const sorted = sortTrades(trades);
  const ledger = new Ledger();
  const pnlAt: number[] = [];
  let i = 0;
  let capital = 0;
  const applyUntil = (t: number) => {
    while (i < sorted.length && sorted[i].time <= t) {
      ledger.apply(sorted[i]);
      if (sorted[i].time > from && sorted[i].time <= to) capital = Math.max(capital, ledger.costBasis());
      i++;
    }
  };
  applyUntil(from);
  capital = Math.max(capital, ledger.costBasis());
  for (const t of times) {
    applyUntil(t);
    pnlAt.push(ledger.pnl(book, t));
  }
  applyUntil(to);
  return { pnlAt, capital, ledger };
}

const linspace = (from: number, to: number, n: number) =>
  Array.from({ length: n }, (_, k) => (n === 1 ? to : from + ((to - from) * k) / (n - 1)));

/** Realized PnL of each sell (average cost), keyed by `tx:logIndex`. Buys realize nothing. */
export function realizedByTrade(trades: readonly Trade[]): Map<string, number> {
  const ledger = new Ledger();
  const out = new Map<string, number>();
  for (const t of sortTrades(trades)) {
    const r = ledger.apply(t);
    if (t.side === "sell") out.set(`${t.tx}:${t.logIndex}`, r);
  }
  return out;
}

// ------------------------------------------------------------------------------------------ windows

export function windowFor(period: Period, asOf: number, firstTradeAt: number | null): { from: number; to: number } {
  // Windows are (from, to]: "all" starts just before the first trade so that trade counts.
  if (period === "all") return { from: Math.min(firstTradeAt ?? asOf, asOf) - 1, to: asOf };
  return { from: asOf - PERIOD_SECONDS[period], to: asOf };
}

const inWindow = (trades: readonly Trade[], from: number, to: number) => trades.filter((t) => t.time > from && t.time <= to);

// ------------------------------------------------------------------------------------------ metrics

/** PnL over the window in USD and as a share of the window's capital. */
export function pnl(trades: readonly Trade[], book: PriceBook, from: number, to: number) {
  const { pnlAt, capital } = walk(trades, book, from, to, [from, to]);
  const usd = pnlAt[1] - pnlAt[0];
  return { usd, pct: capital > EPS ? usd / capital : 0, capital };
}

/** Share of closed positions (closed inside the window) that made money. Null below the minimum. */
export function winRate(closed: readonly ClosedPosition[], min = MIN_CLOSED_FOR_WIN_RATE) {
  const n = closed.length;
  if (n < min) return { rate: null, count: n };
  return { rate: closed.filter((c) => c.pnlUsd > 0).length / n, count: n };
}

/** Largest fall from a peak of `capital + pnl`, as a share of that peak. */
export function maxDrawdown(pnlSeries: readonly number[], capital: number): number {
  if (capital <= EPS || pnlSeries.length === 0) return 0;
  const base = pnlSeries[0];
  let peak = -Infinity;
  let dd = 0;
  for (const p of pnlSeries) {
    const equity = capital + (p - base);
    peak = Math.max(peak, equity);
    if (peak > EPS) dd = Math.max(dd, (peak - equity) / peak);
  }
  return Math.min(1, dd);
}

export function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median time between opening and fully closing a position. */
export const medianHold = (closed: readonly ClosedPosition[]) => median(closed.map((c) => c.closedAt - c.openedAt));

/** Trades per week over the part of the window the wallet was active in (at least a day). */
export function tradesPerWeek(trades: readonly Trade[], from: number, to: number, firstTradeAt: number | null) {
  const n = inWindow(trades, from, to).length;
  if (n === 0 || firstTradeAt === null) return 0;
  const span = Math.max(DAY, to - Math.max(from, firstTradeAt));
  return n / (span / WEEK);
}

export const avgTradeSize = (trades: readonly Trade[]) =>
  trades.length === 0 ? 0 : trades.reduce((a, t) => a + t.usd, 0) / trades.length;

/** Tickers by traded volume, largest first. */
export function topTickers(trades: readonly Trade[]): string[] {
  const vol = new Map<string, number>();
  for (const t of trades) vol.set(t.ticker, (vol.get(t.ticker) ?? 0) + t.usd);
  return [...vol.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/** Current holdings at `t`, valued at the marks, largest first. */
export function holdings(trades: readonly Trade[], book: PriceBook, t: number): Position[] {
  const ledger = new Ledger();
  for (const tr of sortTrades(trades)) if (tr.time <= t) ledger.apply(tr);
  const rows: Position[] = [];
  for (const [ticker, h] of ledger.holdings) {
    if (h.qty <= EPS) continue;
    const price = priceAt(book, ticker, t) ?? h.cost / h.qty;
    rows.push({ ticker, qty: h.qty, avgCost: h.cost / h.qty, costBasis: h.cost, price, value: h.qty * price, unrealizedUsd: h.qty * price - h.cost, share: 0 });
  }
  const total = rows.reduce((a, r) => a + r.value, 0);
  for (const r of rows) r.share = total > EPS ? r.value / total : 0;
  return rows.sort((a, b) => b.value - a.value);
}

/** The largest holding's share of all holdings. Null with no holdings. */
export const concentration = (positions: readonly Position[]) => (positions.length === 0 ? null : Math.max(...positions.map((p) => p.share)));

/** Average trade size as a share of the pool's liquidity at the time. */
export function liquidityImpact(trades: readonly Trade[]): number | null {
  const valid = trades.filter((t) => t.poolLiquidityUsd > 0);
  if (valid.length === 0) return null;
  return valid.reduce((a, t) => a + t.usd / t.poolLiquidityUsd, 0) / valid.length;
}

/** Share of active weeks (any trade, or PnL moved) that ended up. */
export function consistency(trades: readonly Trade[], book: PriceBook, from: number, to: number) {
  const bounds: number[] = [];
  for (let t = from; t < to; t += WEEK) bounds.push(t);
  bounds.push(to);
  if (bounds.length < 2) return { share: null, profitable: 0, active: 0 };
  const { pnlAt, capital } = walk(trades, book, from, to, bounds);
  let active = 0;
  let profitable = 0;
  for (let k = 1; k < bounds.length; k++) {
    const delta = pnlAt[k] - pnlAt[k - 1];
    const traded = trades.some((t) => t.time > bounds[k - 1] && t.time <= bounds[k]);
    if (!traded && Math.abs(delta) <= 0.001 * Math.max(capital, 1)) continue;
    active++;
    if (delta > 0) profitable++;
  }
  return { share: active === 0 ? null : profitable / active, profitable, active };
}

export function styleFor(medianHoldSec: number | null): Style | null {
  if (medianHoldSec === null) return null;
  if (medianHoldSec < DAY) return "Day";
  if (medianHoldSec < 21 * DAY) return "Swing";
  return "Position";
}

// ------------------------------------------------------------------------------------- copy replay

/** The rules the replay assumes: the Balanced preset (lib/copy/rules.ts), as a new vault starts. */
export const SIM_RULES = { weekdayGuardBps: 100, offHoursGuardBps: 200, copyShare: 0.1, minTradeUsd: 5 } as const;

/**
 * What a follower's vault would have done, trade by trade, with the vault's own rules (lib/copy/engine.ts):
 * - The copy lands about one block later, so it sees the pool at `nextBlockPrice` and pays the same fee and
 *   slippage ratio the leader paid: it executes at nextBlockPrice × (leader's execution price / midPrice).
 * - Price guard, as the vault checks it inside the swap: while the 24/5 session is open (LIVE) the fill must
 *   be within 1% of the real price, stood in for historically by the pool price right after the leader's trade
 *   (`midPrice`); from Friday 20:00 to Sunday 20:00 New York (HELD) within 2% of Friday's close, from the
 *   price book.
 * - TOO_SMALL: a follower copying 10% skips anything under $5, so leader buys under $50 aren't copied; a sale
 *   that would leave less than $5 sells the whole position instead, and one under $5 is skipped.
 * - Sizing is otherwise proportional (a buy copies the same USD amount; a sell the same fraction of the
 *   follower's holding), so % figures use the leader's capital. No per-trade caps, exposure limits or fees.
 */
export function copyTrades(trades: readonly Trade[], book?: PriceBook) {
  const leader = new Map<string, number>();
  const follower = new Map<string, number>();
  const out: Trade[] = [];
  const skippedAt: number[] = [];
  const share = SIM_RULES.copyShare;
  const min = SIM_RULES.minTradeUsd;
  for (const t of sortTrades(trades)) {
    const before = leader.get(t.ticker) ?? 0;
    leader.set(t.ticker, t.side === "buy" ? before + t.qty : Math.max(0, before - t.qty));
    const mid = t.midPrice ?? t.price;
    const fill = t.nextBlockPrice * (t.price / mid);
    // The pool right after the leader's trade stands in for a live feed (age 0); on the weekend it's held.
    const closed = weekendClosed(t.time);
    const mode = guardMode(closed ? t.time - lastOpenBefore(t.time) : 0, undefined, undefined, closed);
    if (mode === null) {
      skippedAt.push(t.time); // STALE_PRICE
      continue;
    }
    const reference = mode === "held" && book ? (priceAt(book, t.ticker, lastOpenBefore(t.time)) ?? mid) : mid;
    const guard = mode === "live" ? SIM_RULES.weekdayGuardBps : SIM_RULES.offHoursGuardBps;
    if (t.side === "buy") {
      if (t.usd * share < min || !buyPasses(fill, reference, guard)) {
        skippedAt.push(t.time); // TOO_SMALL or PRICE_GUARD
        continue;
      }
      const qty = t.usd / fill;
      follower.set(t.ticker, (follower.get(t.ticker) ?? 0) + qty);
      out.push({ ...t, qty, price: fill, usd: t.usd });
    } else {
      if (before <= EPS) continue;
      const held = follower.get(t.ticker) ?? 0;
      if (held <= EPS) continue; // NOT_HELD
      let qty = held * Math.min(1, t.qty / before);
      if ((held - qty) * fill * share < min) qty = held; // no dust
      else if (qty * fill * share < min) {
        skippedAt.push(t.time); // TOO_SMALL
        continue;
      }
      if (!sellPasses(fill, reference, guard)) {
        skippedAt.push(t.time); // PRICE_GUARD
        continue;
      }
      follower.set(t.ticker, held - qty);
      out.push({ ...t, qty, price: fill, usd: qty * fill });
    }
  }
  return { trades: out, skipped: skippedAt.length, skippedAt };
}

/** The copier's PnL over the window, as a share of the leader's capital (proportional sizing). */
export function copiedPnl(trades: readonly Trade[], book: PriceBook, from: number, to: number) {
  const { trades: copies, skippedAt } = copyTrades(trades, book);
  const leaderCapital = pnl(trades, book, from, to).capital;
  const { pnlAt } = walk(copies, book, from, to, [from, to]);
  const usd = pnlAt[1] - pnlAt[0];
  const skipped = skippedAt.filter((t) => t >= from && t <= to).length;
  return { usd, pct: leaderCapital > EPS ? usd / leaderCapital : 0, skipped };
}

/** Leader and copier PnL since the window start, sampled for the chart. */
export function curve(trades: readonly Trade[], book: PriceBook, from: number, to: number, n = SAMPLES): CurvePoint[] {
  const times = linspace(from, to, n);
  const leader = walk(trades, book, from, to, times).pnlAt;
  const copier = walk(copyTrades(trades, book).trades, book, from, to, times).pnlAt;
  return times.map((t, k) => ({ t, leader: leader[k] - leader[0], copier: copier[k] - copier[0] }));
}

// ------------------------------------------------------------------------------------------ flags

/** Reasons a wallet is left out of rankings. Each one is explained to whoever opens it directly. */
export function flags(record: Pick<TraderRecord, "isContract" | "trades">): Flag[] {
  const out: Flag[] = [];
  const trades = sortTrades(record.trades);
  if (record.isContract)
    out.push({ kind: "contract", reason: "This address is a smart contract, not a person's wallet. Its trades are a program's, not a trader's." });

  const perDay = new Map<number, number>();
  for (const t of trades) perDay.set(Math.floor(t.time / DAY), (perDay.get(Math.floor(t.time / DAY)) ?? 0) + 1);
  const busiest = Math.max(0, ...perDay.values());
  if (busiest > MAX_TRADES_PER_DAY)
    out.push({
      kind: "high-frequency",
      reason: `Up to ${busiest} trades in a single day. Copies land about a second later, so this pace can't be followed.`,
    });

  const sides = new Map<string, Set<string>>();
  for (const t of trades) {
    const k = `${t.block}:${t.ticker}`;
    const s = sides.get(k) ?? new Set<string>();
    s.add(t.side);
    sides.set(k, s);
  }
  if ([...sides.values()].some((s) => s.size === 2))
    out.push({ kind: "same-block", reason: "Bought and sold the same stock in the same block, a pattern of bots and sandwich trades." });

  const trips = washRoundTrips(trades);
  if (trips >= WASH_MIN_ROUND_TRIPS)
    out.push({
      kind: "wash",
      reason: `${trips} round trips with the same counterparty within a day, a sign of wash trading to inflate volume.`,
    });
  return out;
}

/** Buys from a counterparty followed within a day by a sell of the same stock back to that counterparty. */
export function washRoundTrips(trades: readonly Trade[]): number {
  const open: Trade[] = [];
  let trips = 0;
  for (const t of sortTrades(trades)) {
    if (!t.counterparty) continue;
    if (t.side === "buy") {
      open.push(t);
      continue;
    }
    const k = open.findIndex((b) => b.ticker === t.ticker && b.counterparty === t.counterparty && t.time - b.time <= DAY);
    if (k >= 0) {
      trips++;
      open.splice(k, 1);
    }
  }
  return trips;
}

// --------------------------------------------------------------------------------------- copy fit

export interface FitInputs {
  hasTrades: boolean;
  /** 30-day copied PnL, share of capital. */
  copiedPct30d: number;
  /** 90-day max drawdown, 0–1. */
  maxDrawdown90d: number;
  historyDays: number;
  medianHold90dSec: number | null;
  liquidityImpact90d: number | null;
  consistency90d: { share: number | null; profitable: number; active: number };
}

const WEIGHTS = { copied: 30, drawdown: 20, history: 15, hold: 15, liquidity: 10, consistency: 10 } as const;

/**
 * Copy fit, 0–100: how well a wallet suits being copied by a vault a second behind it. Weighted parts:
 * - 30 copied PnL (30 days): −10% scores 0, +30% or better scores full.
 * - 20 max drawdown (90 days): 0% scores full, 50% or worse scores 0; scaled by history (a wallet that hasn't
 *   had time to fall hasn't proven it won't).
 * - 15 history: full from 30 days since the first trade.
 * - 15 median hold (90 days): under an hour scores 0 (too fast to copy); a week or longer scores full.
 * - 10 liquidity impact (90 days): 0% of the pool scores full, 2% or more scores 0.
 * - 10 consistency (90 days): the share of active weeks that were profitable, scaled down below 4 active weeks.
 */
export function copyFit(x: FitInputs): { score: number; parts: FitPart[] } {
  const part = (key: FitPart["key"], label: string, score: number, sentence: string): FitPart => {
    const s = x.hasTrades ? clamp01(score) : 0;
    return { key, label, weight: WEIGHTS[key], score: s, points: WEIGHTS[key] * s, sentence: x.hasTrades ? sentence : "No Stock Token trades to measure." };
  };
  const hold = x.medianHold90dSec;
  const holdScore = hold === null || hold < HOUR ? 0 : 0.25 + (0.75 * Math.log(hold / HOUR)) / Math.log(WEEK / HOUR);
  const days = Math.floor(x.historyDays);
  const c = x.consistency90d;
  const parts = [
    part(
      "copied",
      "Copied PnL, 30 days",
      (x.copiedPct30d + 0.1) / 0.4,
      `Copies would have ${x.copiedPct30d >= 0 ? "made" : "lost"} ${pct(Math.abs(x.copiedPct30d))} over 30 days.`,
    ),
    part(
      "drawdown",
      "Max drawdown, 90 days",
      (1 - x.maxDrawdown90d / 0.5) * Math.min(1, days / 30),
      `The worst drop was ${pct(x.maxDrawdown90d)} in the last 90 days${days >= 30 ? "" : days < 1 ? ", over less than a day" : `, over only ${days} day${days === 1 ? "" : "s"}`}.`,
    ),
    part(
      "history",
      "History",
      days / 30,
      days >= 30
        ? `Trading Stock Tokens for ${days} days.`
        : `${days < 1 ? "Less than a day" : `Only ${days} day${days === 1 ? "" : "s"}`} of history; full marks need 30.`,
    ),
    part(
      "hold",
      "Median hold",
      holdScore,
      hold === null
        ? "No closed positions in 90 days to measure a hold time."
        : hold < HOUR
          ? `Holds for ${duration(hold)} at the median, too fast for a copy a second behind.`
          : `Holds for ${duration(hold)} at the median.`,
    ),
    part(
      "liquidity",
      "Liquidity impact",
      x.liquidityImpact90d === null ? 0 : 1 - x.liquidityImpact90d / 0.02,
      x.liquidityImpact90d === null ? "No trades in 90 days." : `An average trade is ${pct(x.liquidityImpact90d, 2)} of the pool it trades in.`,
    ),
    part(
      "consistency",
      "Consistency",
      (c.share ?? 0) * Math.min(1, c.active / MIN_WEEKS_FOR_CONSISTENCY),
      c.share === null
        ? "No active weeks in 90 days."
        : `Profitable in ${c.profitable} of ${c.active} active week${c.active === 1 ? "" : "s"}${c.active < MIN_WEEKS_FOR_CONSISTENCY ? `; full credit needs ${MIN_WEEKS_FOR_CONSISTENCY}` : ""}.`,
    ),
  ];
  return { score: Math.round(parts.reduce((a, p) => a + p.points, 0)), parts };
}

// --------------------------------------------------------------------------------------- analysis

/** Every metric for one wallet over one period, plus what the Copy fit needs. */
export function computeStats(trades: readonly Trade[], book: PriceBook, asOf: number, period: Period): TraderStats {
  const sorted = sortTrades(trades.filter((t) => t.time <= asOf));
  const firstTradeAt = sorted.length ? sorted[0].time : null;
  const { from, to } = windowFor(period, asOf, firstTradeAt);
  const windowTrades = inWindow(sorted, from, to);
  const times = linspace(from, to, SAMPLES);
  const { pnlAt, capital, ledger } = walk(sorted, book, from, to, times);
  const pnlUsd = pnlAt[pnlAt.length - 1] - pnlAt[0];
  const closed = ledger.closed.filter((c) => c.closedAt > from && c.closedAt <= to);
  const copied = copiedPnl(sorted, book, from, to);
  const hold = medianHold(closed);
  const positions = holdings(sorted, book, to);
  return {
    period,
    from,
    to,
    trades: windowTrades.length,
    capitalUsd: capital,
    pnlUsd,
    pnlPct: capital > EPS ? pnlUsd / capital : 0,
    copiedPnlUsd: copied.usd,
    copiedPnlPct: copied.pct,
    copySkipped: copied.skipped,
    winRate: winRate(closed).rate,
    closedPositions: closed.length,
    maxDrawdown: maxDrawdown(pnlAt, capital),
    medianHoldSec: hold,
    tradesPerWeek: tradesPerWeek(sorted, from, to, firstTradeAt),
    avgTradeUsd: avgTradeSize(windowTrades),
    volumeUsd: windowTrades.reduce((sum, t) => sum + t.usd, 0),
    tickerCount: new Set(windowTrades.map((t) => t.ticker)).size,
    topTickers: topTickers(windowTrades).slice(0, 3),
    concentration: concentration(positions),
    liquidityImpact: liquidityImpact(windowTrades),
    consistency: consistency(sorted, book, from, to).share,
    historyDays: firstTradeAt === null ? 0 : (asOf - firstTradeAt) / DAY,
    firstTradeAt,
    style: styleFor(hold),
  };
}

/** Copy fit from the windows it's defined on (30 days for copied PnL, 90 days for the rest). */
export function computeCopyFit(trades: readonly Trade[], book: PriceBook, asOf: number) {
  const s30 = computeStats(trades, book, asOf, "30d");
  const s90 = computeStats(trades, book, asOf, "90d");
  return copyFit({
    hasTrades: trades.some((t) => t.time <= asOf),
    copiedPct30d: s30.copiedPnlPct,
    maxDrawdown90d: s90.maxDrawdown,
    historyDays: s90.historyDays,
    medianHold90dSec: s90.medianHoldSec,
    liquidityImpact90d: s90.liquidityImpact,
    consistency90d: consistency(trades, book, s90.from, s90.to),
  });
}

// ---------------------------------------------------------------------------------------- wording

export function pct(x: number, digits = 1): string {
  return `${(x * 100).toFixed(digits)}%`;
}

export function duration(sec: number): string {
  if (sec < 60) return "under a minute";
  if (sec < HOUR) return `${Math.round(sec / 60)} min`;
  if (sec < DAY) return `${Math.round(sec / HOUR)} h`;
  const n = (x: number, unit: string) => `${x} ${unit}${x === 1 ? "" : "s"}`;
  if (sec < 2 * WEEK) return n(Math.round(sec / DAY), "day");
  if (sec < 60 * DAY) return n(Math.round(sec / WEEK), "week");
  return n(Math.round(sec / (30 * DAY)), "month");
}
