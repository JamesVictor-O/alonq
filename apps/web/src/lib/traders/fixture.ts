/**
 * Demo dataset: ~40 wallets trading 10 Stock Tokens over 180 days on simulated hourly prices. Seeded, so
 * every run produces the same data. Only the raw trades (plus followers, claimed handles and whether the
 * address is a contract) are generated; every number the UI shows is computed from them by stats.ts.
 */
import { getAddress } from "viem";
import type { Address, Dataset, Hash, PriceBook, TickerInfo, Trade, TraderRecord } from "./types";
import { DAY, HOUR } from "./stats";

/** The fixture's "now": Thursday 19 Nov 2026, 21:00 UTC. */
export const FIXTURE_AS_OF = Date.UTC(2026, 10, 19, 21) / 1000;
const SPAN_DAYS = 180;
const START = FIXTURE_AS_OF - SPAN_DAYS * DAY;
const BASE_BLOCK = 4_000_000; // Robinhood Chain blocks are ~0.1 s
const blockAt = (t: number) => BASE_BLOCK + Math.floor((t - START) * 10);

interface TickerSpec extends TickerInfo {
  start: number;
  vol: number;
  drift: number;
  liquidity: number;
}

const TICKERS: TickerSpec[] = [
  { symbol: "NVDA", name: "NVIDIA", start: 168, vol: 0.45, drift: 0.35, liquidity: 4_000_000 },
  { symbol: "TSLA", name: "Tesla", start: 395, vol: 0.62, drift: 0.05, liquidity: 3_000_000 },
  { symbol: "AAPL", name: "Apple", start: 224, vol: 0.24, drift: 0.12, liquidity: 3_500_000 },
  { symbol: "GOOGL", name: "Alphabet", start: 262, vol: 0.3, drift: 0.2, liquidity: 2_000_000 },
  { symbol: "MSFT", name: "Microsoft", start: 492, vol: 0.24, drift: 0.1, liquidity: 2_500_000 },
  { symbol: "AMZN", name: "Amazon", start: 221, vol: 0.32, drift: 0.08, liquidity: 2_000_000 },
  { symbol: "META", name: "Meta Platforms", start: 705, vol: 0.38, drift: 0.04, liquidity: 1_500_000 },
  { symbol: "AMD", name: "AMD", start: 232, vol: 0.55, drift: 0.15, liquidity: 1_100_000 },
  { symbol: "COIN", name: "Coinbase", start: 318, vol: 0.85, drift: -0.2, liquidity: 450_000 },
  { symbol: "SPY", name: "S&P 500 ETF", start: 655, vol: 0.15, drift: 0.09, liquidity: 6_000_000 },
];

// ----------------------------------------------------------------------------------------- random

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
type Rng = ReturnType<typeof mulberry32>;
const between = (r: Rng, lo: number, hi: number) => lo + (hi - lo) * r();
const logBetween = (r: Rng, lo: number, hi: number) => Math.exp(between(r, Math.log(lo), Math.log(hi)));
const gauss = (r: Rng) => Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());
const pick = <T,>(r: Rng, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
const hex = (r: Rng, bytes: number) => Array.from({ length: bytes }, () => Math.floor(r() * 256).toString(16).padStart(2, "0")).join("");

// ----------------------------------------------------------------------------------------- prices

function buildPrices(r: Rng): PriceBook {
  const book: Record<string, Array<[number, number]>> = {};
  const steps = SPAN_DAYS * 24 + 24;
  const dt = 1 / (365 * 24);
  for (const t of TICKERS) {
    const marks: Array<[number, number]> = [];
    let p = t.start;
    let regime = 0;
    for (let k = 0; k <= steps; k++) {
      if (k % (24 * 14) === 0) regime = gauss(r) * 0.6; // a new trend every two weeks
      const mu = t.drift + regime;
      p *= Math.exp((mu - (t.vol * t.vol) / 2) * dt + t.vol * Math.sqrt(dt) * gauss(r));
      marks.push([START - DAY + k * HOUR, Math.round(p * 100) / 100]);
    }
    book[t.symbol] = marks;
  }
  return book;
}

const mark = (book: PriceBook, ticker: string, t: number) => {
  const m = book[ticker];
  const i = Math.max(0, Math.min(m.length - 1, Math.floor((t - m[0][0]) / HOUR)));
  return m[i][1];
};
const spec = (symbol: string) => TICKERS.find((t) => t.symbol === symbol)!;

// ----------------------------------------------------------------------------------------- traders

interface Profile {
  holdSec: [number, number];
  tripsPerMonth: [number, number];
  sizeUsd: [number, number];
  /** 0 random, 1 picks the best of several entries; negative picks the worst. */
  skill: [number, number];
  historyDays: [number, number];
  tickers: string[];
  partialExit?: number;
  /** Multiplier on next-block slippage: >1 for wallets that move thin pools. */
  impact?: number;
}

const STYLES: Record<string, Profile> = {
  swing: { holdSec: [2 * DAY, 10 * DAY], tripsPerMonth: [4, 10], sizeUsd: [2_000, 15_000], skill: [0.3, 0.75], historyDays: [60, 178], tickers: ["NVDA", "AAPL", "MSFT", "GOOGL", "AMZN", "META", "SPY", "TSLA"], partialExit: 0.35 },
  position: { holdSec: [20 * DAY, 80 * DAY], tripsPerMonth: [1, 3], sizeUsd: [10_000, 60_000], skill: [0.4, 0.75], historyDays: [100, 178], tickers: ["SPY", "MSFT", "AAPL", "GOOGL", "NVDA", "AMZN"], partialExit: 0.5 },
  day: { holdSec: [HOUR, 8 * HOUR], tripsPerMonth: [25, 60], sizeUsd: [1_000, 8_000], skill: [0.15, 0.6], historyDays: [30, 150], tickers: ["TSLA", "NVDA", "AMD", "COIN", "META"] },
  thin: { holdSec: [6 * HOUR, 4 * DAY], tripsPerMonth: [6, 14], sizeUsd: [15_000, 40_000], skill: [0.3, 0.6], historyDays: [40, 140], tickers: ["COIN", "AMD"], impact: 2.5 },
  fresh: { holdSec: [DAY, 6 * DAY], tripsPerMonth: [6, 12], sizeUsd: [1_000, 6_000], skill: [0.3, 0.7], historyDays: [6, 25], tickers: ["NVDA", "AAPL", "TSLA", "GOOGL"] },
};

const HANDLES = ["ridgeline_cap", "mara_trades", "slowmoney", "quietcompounder", "deltaseeker", "patientpaula", "tidecharts", "barbell_ben", "lowfloat_lou", "sundaysizing", "copperpond"];

class Builder {
  constructor(
    private r: Rng,
    private book: PriceBook,
  ) {}

  address(): Address {
    return getAddress(`0x${hex(this.r, 20)}`);
  }

  private tx(): Hash {
    return `0x${hex(this.r, 32)}`;
  }

  trade(
    ticker: string,
    side: Trade["side"],
    t: number,
    usd: number,
    impact = 1,
    at?: { block: number; tx: Hash; logIndex: number },
    fixedPrice?: number,
  ): Trade {
    const s = spec(ticker);
    const m = mark(this.book, ticker, t);
    const slip = 0.0005 + (0.5 * usd) / s.liquidity;
    const price = fixedPrice ?? m * (side === "buy" ? 1 + slip : 1 - slip);
    // The pool one block later: noise grows with the trade's share of the pool.
    const move = (0.0025 + (0.9 * usd * impact) / s.liquidity) * gauss(this.r);
    const qty = usd / price;
    return {
      tx: at?.tx ?? this.tx(),
      logIndex: at?.logIndex ?? Math.floor(this.r() * 40),
      block: at?.block ?? blockAt(t),
      time: Math.round(t),
      ticker,
      side,
      qty,
      price,
      usd: qty * price,
      poolLiquidityUsd: s.liquidity * between(this.r, 0.8, 1.2),
      nextBlockPrice: price * (1 + move),
    };
  }

  /** Buy, hold, sell (in one or two parts). Positions in one ticker never overlap. */
  roundTrips(p: Profile, busy: Map<string, number>): Trade[] {
    const r = this.r;
    const history = between(r, ...p.historyDays) * DAY;
    const first = FIXTURE_AS_OF - history;
    const trips = Math.max(1, Math.round((between(r, ...p.tripsPerMonth) * history) / (30 * DAY)));
    const skill = between(r, ...p.skill);
    const out: Trade[] = [];
    // Trips are spread along the history: trip k starts somewhere in its own slot.
    const slot = (FIXTURE_AS_OF - HOUR - first) / trips;
    for (let k = 0; k < trips; k++) {
      const ticker = pick(r, p.tickers);
      const candidates = Math.abs(skill) > r() ? 3 : 1;
      const lo = Math.max(first + k * slot, busy.get(ticker) ?? 0);
      const hi = first + (k + 1) * slot;
      if (lo >= hi) continue; // still holding this ticker: skip the trip
      let best: { entry: number; hold: number; ret: number } | null = null;
      for (let c = 0; c < candidates; c++) {
        const entry = between(r, lo, hi);
        const hold = logBetween(r, ...p.holdSec);
        const exit = Math.min(entry + hold, FIXTURE_AS_OF);
        const ret = mark(this.book, ticker, exit) / mark(this.book, ticker, entry) - 1;
        if (!best || (skill >= 0 ? ret > best.ret : ret < best.ret)) best = { entry, hold, ret };
      }
      if (!best || best.entry >= FIXTURE_AS_OF - HOUR) continue;
      const usd = logBetween(r, ...p.sizeUsd);
      const buy = this.trade(ticker, "buy", best.entry, usd, p.impact);
      out.push(buy);
      const exit = best.entry + best.hold;
      busy.set(ticker, exit + HOUR);
      if (exit >= FIXTURE_AS_OF) continue; // still open
      const partial = p.partialExit !== undefined && r() < p.partialExit;
      const exitValue = (q: number, t: number) => q * mark(this.book, ticker, t);
      if (partial) {
        const mid = best.entry + best.hold * between(r, 0.4, 0.7);
        const half = this.trade(ticker, "sell", mid, exitValue(buy.qty / 2, mid), p.impact);
        const rest = this.trade(ticker, "sell", exit, exitValue(buy.qty - half.qty, exit), p.impact);
        out.push(half, rest);
      } else {
        out.push(this.trade(ticker, "sell", exit, exitValue(buy.qty, exit), p.impact));
      }
    }
    return out;
  }
}

function record(b: Builder, r: Rng, trades: Trade[], extra: Partial<TraderRecord> = {}): TraderRecord {
  return { address: b.address(), claimed: false, followers: Math.round(logBetween(r, 1, 400)), isContract: false, trades, ...extra };
}

export function buildFixture(seed = 4663): Dataset {
  const r = mulberry32(seed);
  const book = buildPrices(r);
  const b = new Builder(r, book);
  const traders: TraderRecord[] = [];
  const add = (style: keyof typeof STYLES, count: number) => {
    for (let i = 0; i < count; i++) traders.push(record(b, r, b.roundTrips(STYLES[style], new Map())));
  };

  add("swing", 12);
  add("position", 6);
  add("day", 8);
  add("thin", 4);
  add("fresh", 4);

  // A concentrated NVDA specialist.
  traders.push(
    record(b, r, b.roundTrips({ holdSec: [DAY, 7 * DAY], tripsPerMonth: [8, 8], sizeUsd: [20_000, 50_000], skill: [0.7, 0.8], historyDays: [170, 170], tickers: ["NVDA"], partialExit: 0.4 }, new Map()), {
      followers: 612,
      handle: "nvda_maxi",
      claimed: true,
    }),
  );

  // A high-frequency wallet: minutes-long holds, about 50 trades a day (busy, but under the bot threshold).
  traders.push(record(b, r, b.roundTrips({ holdSec: [2 * 60, 20 * 60], tripsPerMonth: [750, 750], sizeUsd: [500, 3_000], skill: [0.1, 0.3], historyDays: [45, 45], tickers: ["TSLA", "NVDA", "SPY"] }, new Map())));

  // A lucky one-trade wallet: one well-timed COIN buy, still held.
  {
    let best = { ticker: "NVDA", t: FIXTURE_AS_OF - 40 * DAY, ret: -Infinity };
    for (const { symbol } of TICKERS)
      for (let t = FIXTURE_AS_OF - 60 * DAY; t < FIXTURE_AS_OF - 20 * DAY; t += 6 * HOUR) {
        const ret = mark(book, symbol, FIXTURE_AS_OF) / mark(book, symbol, t);
        if (ret > best.ret) best = { ticker: symbol, t, ret };
      }
    traders.push(record(b, r, [b.trade(best.ticker, "buy", best.t, 30_000)], { followers: 41 }));
  }

  // A wallet with a big drawdown: large, concentrated and badly timed.
  traders.push(record(b, r, b.roundTrips({ holdSec: [10 * DAY, 40 * DAY], tripsPerMonth: [3, 4], sizeUsd: [40_000, 80_000], skill: [-0.9, -0.7], historyDays: [150, 150], tickers: ["COIN", "TSLA"] }, new Map())));

  // Bot 1: a contract that buys and sells in the same block (sandwich-style).
  {
    const trades: Trade[] = [];
    for (let d = 0; d < 20; d++)
      for (let k = 0; k < 30; k++) {
        const t = FIXTURE_AS_OF - (d + 1) * DAY + k * 40 * 60;
        const block = blockAt(t);
        const ticker = pick(r, ["NVDA", "TSLA"]);
        const tx = `0x${hex(r, 32)}` as Hash;
        // Buys ahead of a victim and sells right after, in the same block, for a small spread.
        const m = mark(book, ticker, t);
        const buy = b.trade(ticker, "buy", t, 4_000, 1, { block, tx, logIndex: 1 }, m);
        trades.push(buy, b.trade(ticker, "sell", t, buy.qty * m * 1.0015, 1, { block, tx, logIndex: 3 }, m * 1.0015));
      }
    traders.push(record(b, r, trades, { isContract: true, followers: 0 }));
  }

  // Bot 2: 200 trades a day for five days, washing volume with one counterparty.
  {
    const trades: Trade[] = [];
    const counterparty = b.address();
    for (let d = 0; d < 5; d++)
      for (let k = 0; k < 100; k++) {
        const t = FIXTURE_AS_OF - (d + 3) * DAY + k * 10 * 60;
        // Washing: buys from and sells back to the same counterparty at the same price.
        const m = mark(book, "AMD", t);
        const buy = { ...b.trade("AMD", "buy", t, 2_500, 1, undefined, m), counterparty };
        const sell = { ...b.trade("AMD", "sell", t + 4 * 60, buy.qty * m, 1, undefined, m), counterparty };
        trades.push(buy, sell);
      }
    traders.push(record(b, r, trades, { followers: 0 }));
  }

  // Claimed handles on a dozen ordinary wallets.
  const claimable = traders.filter((t) => !t.isContract && t.followers > 0 && !t.claimed);
  HANDLES.forEach((handle, i) => {
    const t = claimable[(i * 7) % claimable.length];
    if (!t.claimed) Object.assign(t, { handle, claimed: true });
  });

  return {
    asOf: FIXTURE_AS_OF,
    live: false,
    chainId: 4663,
    tickers: TICKERS.map(({ symbol, name }) => ({ symbol, name })),
    prices: book,
    traders,
  };
}

