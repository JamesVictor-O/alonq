import { describe, expect, it } from "vitest";
import type { Address, PriceBook, Trade } from "./types";
import {
  DAY,
  HOUR,
  Ledger,
  WEEK,
  avgTradeSize,
  computeCopyFit,
  computeStats,
  concentration,
  consistency,
  copiedPnl,
  copyFit,
  copyTrades,
  curve,
  duration,
  flags,
  holdings,
  liquidityImpact,
  maxDrawdown,
  median,
  medianHold,
  pnl,
  priceAt,
  styleFor,
  topTickers,
  tradesPerWeek,
  washRoundTrips,
  winRate,
} from "./stats";

const T0 = 1_700_000_000;
const ASOF = T0 + 100 * DAY;
/** T0 is a Tuesday; the following Friday and Saturday, New York daytime. */
const FRIDAY = Date.UTC(2023, 10, 17, 18) / 1000;
const SATURDAY = Date.UTC(2023, 10, 18, 16) / 1000;
let n = 0;

function trade(p: Partial<Trade> & Pick<Trade, "time" | "side" | "qty" | "price">): Trade {
  n++;
  return {
    tx: `0x${n.toString(16).padStart(64, "0")}`,
    logIndex: 0,
    block: Math.floor((p.time - T0) * 10),
    ticker: "NVDA",
    usd: p.qty * p.price,
    poolLiquidityUsd: 1_000_000,
    nextBlockPrice: p.price,
    ...p,
  };
}

/** A flat price book with a few explicit marks. */
const book = (marks: Record<string, Array<[number, number]>>): PriceBook => marks;
const flat = (price: number, ticker = "NVDA") => book({ [ticker]: [[T0 - DAY, price]] });

describe("priceAt", () => {
  const b = book({ NVDA: [[T0, 100], [T0 + DAY, 110], [T0 + 2 * DAY, 120]] });
  it("returns the last mark at or before t", () => {
    expect(priceAt(b, "NVDA", T0 + DAY)).toBe(110);
    expect(priceAt(b, "NVDA", T0 + DAY + 5)).toBe(110);
    expect(priceAt(b, "NVDA", T0 + 10 * DAY)).toBe(120);
  });
  it("uses the first mark before the book starts, and null for unknown tickers", () => {
    expect(priceAt(b, "NVDA", T0 - 1)).toBe(100);
    expect(priceAt(b, "TSLA", T0)).toBeNull();
  });
});

describe("Ledger (average cost)", () => {
  it("realizes against the average cost and closes a position at zero", () => {
    const l = new Ledger();
    l.apply(trade({ time: T0, side: "buy", qty: 1, price: 100 }));
    l.apply(trade({ time: T0 + 1, side: "buy", qty: 1, price: 200 }));
    expect(l.apply(trade({ time: T0 + 2, side: "sell", qty: 1, price: 180 }))).toBeCloseTo(30);
    expect(l.closed).toHaveLength(0);
    expect(l.apply(trade({ time: T0 + 3, side: "sell", qty: 1, price: 120 }))).toBeCloseTo(-30);
    expect(l.closed).toHaveLength(1);
    expect(l.closed[0].pnlUsd).toBeCloseTo(0);
    expect(l.closed[0].costUsd).toBeCloseTo(300);
  });
  it("only realizes the held part of an oversized sell", () => {
    const l = new Ledger();
    l.apply(trade({ time: T0, side: "buy", qty: 1, price: 100 }));
    expect(l.apply(trade({ time: T0 + 1, side: "sell", qty: 5, price: 110 }))).toBeCloseTo(10);
    expect(l.apply(trade({ time: T0 + 2, side: "sell", qty: 5, price: 110 }))).toBe(0);
  });
});

describe("pnl", () => {
  it("is zero with no trades", () => {
    expect(pnl([], flat(100), T0, ASOF)).toEqual({ usd: 0, pct: 0, capital: 0 });
  });
  it("marks a single open buy to the price book", () => {
    const b = book({ NVDA: [[T0, 100], [T0 + 10 * DAY, 120]] });
    const r = pnl([trade({ time: T0 + DAY, side: "buy", qty: 2, price: 100 })], b, T0, ASOF);
    expect(r.usd).toBeCloseTo(40);
    expect(r.capital).toBeCloseTo(200);
    expect(r.pct).toBeCloseTo(0.2);
  });
  it("counts only the window's change for positions opened before it", () => {
    const b = book({ NVDA: [[T0, 100], [T0 + 50 * DAY, 150], [T0 + 90 * DAY, 165]] });
    const r = pnl([trade({ time: T0 + DAY, side: "buy", qty: 1, price: 100 })], b, T0 + 60 * DAY, ASOF);
    expect(r.usd).toBeCloseTo(15);
    expect(r.capital).toBeCloseTo(100);
  });
});

describe("winRate", () => {
  const closed = (pnls: number[]) => pnls.map((p, i) => ({ ticker: "NVDA", openedAt: T0 + i, closedAt: T0 + i + HOUR, costUsd: 100, pnlUsd: p }));
  it("is hidden below 10 closed positions", () => {
    expect(winRate(closed([1, 2, 3]))).toEqual({ rate: null, count: 3 });
    expect(winRate([])).toEqual({ rate: null, count: 0 });
  });
  it("is the share of profitable closes", () => {
    expect(winRate(closed([1, 1, 1, 1, 1, 1, 1, -1, -1, -1])).rate).toBeCloseTo(0.7);
  });
  it("is 0 when every close lost money", () => {
    expect(winRate(closed(Array(12).fill(-5))).rate).toBe(0);
  });
});

describe("maxDrawdown", () => {
  it("is 0 without capital or with only gains", () => {
    expect(maxDrawdown([0, -50], 0)).toBe(0);
    expect(maxDrawdown([0, 10, 20], 100)).toBe(0);
  });
  it("measures the fall from the peak of capital + PnL", () => {
    // equity 100 → 150 → 75 → 120: (150 − 75) / 150 = 50%
    expect(maxDrawdown([0, 50, -25, 20], 100)).toBeCloseTo(0.5);
  });
});

describe("median and medianHold", () => {
  it("handles empty, odd and even inputs", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
  it("is null with only open positions", () => {
    expect(medianHold([])).toBeNull();
  });
});

describe("tradesPerWeek, avgTradeSize, topTickers", () => {
  const trades = [
    trade({ time: ASOF - 6 * DAY, side: "buy", qty: 1, price: 100 }),
    trade({ time: ASOF - 3 * DAY, side: "buy", qty: 1, price: 300, ticker: "TSLA" }),
    trade({ time: ASOF - DAY, side: "sell", qty: 1, price: 110 }),
  ];
  it("scales by the active part of the window", () => {
    expect(tradesPerWeek(trades, ASOF - 30 * DAY, ASOF, ASOF - 6 * DAY)).toBeCloseTo(3 / (6 / 7));
    expect(tradesPerWeek([], ASOF - WEEK, ASOF, null)).toBe(0);
  });
  it("averages trade size and ranks tickers by volume", () => {
    expect(avgTradeSize(trades)).toBeCloseTo(170);
    expect(avgTradeSize([])).toBe(0);
    expect(topTickers(trades)).toEqual(["TSLA", "NVDA"]);
  });
});

describe("holdings and concentration", () => {
  const b = book({ NVDA: [[T0, 100]], TSLA: [[T0, 300]] });
  it("values open positions and their shares", () => {
    const pos = holdings(
      [trade({ time: T0 + 1, side: "buy", qty: 3, price: 100 }), trade({ time: T0 + 2, side: "buy", qty: 1, price: 300, ticker: "TSLA" })],
      b,
      ASOF,
    );
    expect(pos.map((p) => p.ticker)).toEqual(["NVDA", "TSLA"]);
    expect(pos[0].share).toBeCloseTo(0.5);
    expect(concentration(pos)).toBeCloseTo(0.5);
  });
  it("is null with nothing held", () => {
    expect(concentration(holdings([], b, ASOF))).toBeNull();
  });
});

describe("liquidityImpact", () => {
  it("averages trade size over pool depth", () => {
    expect(
      liquidityImpact([
        trade({ time: T0, side: "buy", qty: 10, price: 100, poolLiquidityUsd: 100_000 }),
        trade({ time: T0 + 1, side: "sell", qty: 10, price: 100, poolLiquidityUsd: 50_000 }),
      ]),
    ).toBeCloseTo(0.015);
    expect(liquidityImpact([])).toBeNull();
  });
});

describe("consistency", () => {
  it("counts profitable active weeks", () => {
    const b = book({ NVDA: [[T0, 100], [T0 + 8 * DAY, 110], [T0 + 15 * DAY, 105], [T0 + 22 * DAY, 120]] });
    const r = consistency([trade({ time: T0 + 1, side: "buy", qty: 1, price: 100 })], b, T0, T0 + 4 * WEEK);
    // Week 1 is active (the buy) but flat; weeks 2 and 4 are up, week 3 is down.
    expect(r).toEqual({ share: 2 / 4, profitable: 2, active: 4 });
  });
  it("is null without activity", () => {
    expect(consistency([], flat(100), T0, ASOF).share).toBeNull();
  });
});

describe("styleFor", () => {
  it("buckets by median hold", () => {
    expect(styleFor(null)).toBeNull();
    expect(styleFor(3 * HOUR)).toBe("Day");
    expect(styleFor(5 * DAY)).toBe("Swing");
    expect(styleFor(40 * DAY)).toBe("Position");
  });
});

describe("copy replay", () => {
  it("copies at the next block's price and sells the same fraction", () => {
    const trades = [
      trade({ time: T0, side: "buy", qty: 10, price: 100, nextBlockPrice: 100.5 }),
      trade({ time: T0 + DAY, side: "sell", qty: 5, price: 120, nextBlockPrice: 119.5 }),
    ];
    const { trades: copies, skipped } = copyTrades(trades);
    expect(skipped).toBe(0);
    expect(copies[0].price).toBe(100.5);
    expect(copies[0].usd).toBeCloseTo(1000);
    expect(copies[1].qty).toBeCloseTo((1000 / 100.5) / 2);
  });
  it("skips a buy whose fill is beyond the weekday guard, and a later sell of that position", () => {
    const trades = [
      trade({ time: T0, side: "buy", qty: 10, price: 100, nextBlockPrice: 102 }),
      trade({ time: T0 + DAY, side: "sell", qty: 10, price: 120, nextBlockPrice: 120 }),
    ];
    const r = copyTrades(trades);
    expect(r.skipped).toBe(1);
    expect(r.trades).toHaveLength(0);
  });
  it("a pool 0.8% off passes the 1% weekday guard (as in the Foundry test)", () => {
    expect(copyTrades([trade({ time: T0, side: "buy", qty: 1, price: 100, nextBlockPrice: 100.8 })]).skipped).toBe(0);
  });
  it("checks the fill like minOut does, so a 1% pool fee counts toward the guard", () => {
    // Leader paid 101 in a 1%-fee pool whose mid is 100; next block the mid is 100.3: the copy fills at ~101.3.
    const t = [trade({ time: T0, side: "buy", qty: 1, price: 101, midPrice: 100, nextBlockPrice: 100.3 })];
    expect(copyTrades(t).skipped).toBe(1);
    expect(copyTrades([{ ...t[0], price: 100.2 }]).skipped).toBe(0);
  });
  it("on a weekend, compares to Friday's close with the 2% guard, and rejects a 4.5x spike", () => {
    const b = book({ NVDA: [[FRIDAY, 100]] });
    const ok = trade({ time: SATURDAY, side: "buy", qty: 1, price: 101.5, midPrice: 101.5, nextBlockPrice: 101.5 });
    expect(copyTrades([ok], b).skipped).toBe(0); // 1.5% from Friday's close: within 2%
    const spike = trade({ time: SATURDAY, side: "buy", qty: 1, price: 450, midPrice: 450, nextBlockPrice: 450 });
    expect(copyTrades([spike], b).skipped).toBe(1);
  });
  it("skips buys too small for a $5 copy at 10%", () => {
    expect(copyTrades([trade({ time: T0, side: "buy", qty: 0.4, price: 100, nextBlockPrice: 100 })]).skipped).toBe(1); // $40
    expect(copyTrades([trade({ time: T0, side: "buy", qty: 0.5, price: 100, nextBlockPrice: 100 })]).skipped).toBe(0); // $50
  });
  it("sells the whole position rather than leave dust under $5", () => {
    const trades = [
      trade({ time: T0, side: "buy", qty: 1, price: 100, nextBlockPrice: 100 }), // a $10 copy at 10%
      trade({ time: T0 + DAY, side: "sell", qty: 0.6, price: 100, nextBlockPrice: 100 }), // would leave $4
    ];
    const r = copyTrades(trades);
    expect(r.trades[1].qty).toBeCloseTo(r.trades[0].qty);
  });
  it("trails the leader slightly when the next block moves against the copy", () => {
    const b = book({ NVDA: [[T0, 100], [T0 + DAY, 120]] });
    const trades = [
      trade({ time: T0 + 1, side: "buy", qty: 10, price: 100, nextBlockPrice: 100.8 }),
      trade({ time: T0 + DAY + 1, side: "sell", qty: 10, price: 120, nextBlockPrice: 119.6 }),
    ];
    const leader = pnl(trades, b, T0, ASOF);
    const copied = copiedPnl(trades, b, T0, ASOF);
    expect(leader.usd).toBeCloseTo(200);
    expect(copied.usd).toBeLessThan(leader.usd);
    expect(copied.usd).toBeGreaterThan(150);
    expect(copied.pct).toBeCloseTo(copied.usd / 1000);
  });
  it("builds leader and copier curves that start at zero", () => {
    const c = curve([trade({ time: T0 + 1, side: "buy", qty: 1, price: 100 })], book({ NVDA: [[T0, 100], [T0 + DAY, 130]] }), T0, T0 + 2 * DAY, 10);
    expect(c).toHaveLength(10);
    expect(c[0]).toMatchObject({ leader: 0, copier: 0 });
    expect(c[9].leader).toBeCloseTo(30);
  });
});

describe("flags", () => {
  const cp = "0x00000000000000000000000000000000000000aa" as Address;
  it("flags nothing for an ordinary wallet, and nothing with no trades", () => {
    expect(flags({ isContract: false, trades: [] })).toEqual([]);
    expect(flags({ isContract: false, trades: [trade({ time: T0, side: "buy", qty: 1, price: 100 })] })).toEqual([]);
  });
  it("flags contracts", () => {
    expect(flags({ isContract: true, trades: [] }).map((f) => f.kind)).toEqual(["contract"]);
  });
  it("flags more than 150 trades in a day, but not 150", () => {
    const midnight = Math.ceil(T0 / DAY) * DAY; // all inside one UTC day
    const day = (k: number) => Array.from({ length: k }, (_, i) => trade({ time: midnight + i * 60, side: i % 2 ? "sell" : "buy", qty: 1, price: 100, block: i * 1000 }));
    expect(flags({ isContract: false, trades: day(150) }).map((f) => f.kind)).toEqual([]);
    expect(flags({ isContract: false, trades: day(151) }).map((f) => f.kind)).toEqual(["high-frequency"]);
  });
  it("flags a buy and a sell of one stock in the same block", () => {
    const f = flags({
      isContract: false,
      trades: [trade({ time: T0, side: "buy", qty: 1, price: 100, block: 7 }), trade({ time: T0, side: "sell", qty: 1, price: 101, block: 7, logIndex: 1 })],
    });
    expect(f.map((x) => x.kind)).toEqual(["same-block"]);
  });
  it("flags repeated round trips with one counterparty", () => {
    const trips = (k: number, gap = HOUR) =>
      Array.from({ length: k }, (_, i) => [
        trade({ time: T0 + i * DAY * 2, side: "buy", qty: 1, price: 100, counterparty: cp }),
        trade({ time: T0 + i * DAY * 2 + gap, side: "sell", qty: 1, price: 100, counterparty: cp }),
      ]).flat();
    expect(washRoundTrips(trips(2))).toBe(2);
    expect(flags({ isContract: false, trades: trips(2) })).toEqual([]);
    expect(flags({ isContract: false, trades: trips(3) }).map((f) => f.kind)).toEqual(["wash"]);
    expect(washRoundTrips(trips(3, 2 * DAY))).toBe(0);
  });
});

describe("copyFit", () => {
  const base = {
    hasTrades: true,
    copiedPct30d: 0.3,
    maxDrawdown90d: 0,
    historyDays: 120,
    medianHold90dSec: 2 * WEEK,
    liquidityImpact90d: 0,
    consistency90d: { share: 1, profitable: 10, active: 10 },
  };
  it("adds up to 100 for a perfect profile, with weights 30/20/15/15/10/10", () => {
    const r = copyFit(base);
    expect(r.score).toBe(100);
    expect(r.parts.map((p) => p.weight)).toEqual([30, 20, 15, 15, 10, 10]);
  });
  it("is 0 with no trades", () => {
    expect(copyFit({ ...base, hasTrades: false }).score).toBe(0);
  });
  it("gives no hold points under an hour, and none for a 50% drawdown", () => {
    const r = copyFit({ ...base, medianHold90dSec: 30 * 60, maxDrawdown90d: 0.5 });
    expect(r.parts.find((p) => p.key === "hold")?.points).toBe(0);
    expect(r.parts.find((p) => p.key === "drawdown")?.points).toBe(0);
    expect(r.score).toBe(65);
  });
  it("scales history up to 30 days and copied PnL from −10% to +30%", () => {
    const r = copyFit({ ...base, historyDays: 15, copiedPct30d: 0.1 });
    expect(r.parts.find((p) => p.key === "history")?.points).toBeCloseTo(7.5);
    expect(r.parts.find((p) => p.key === "copied")?.points).toBeCloseTo(15);
  });
  it("scales consistency below 4 active weeks and drawdown below 30 days of history", () => {
    const r = copyFit({ ...base, historyDays: 3, consistency90d: { share: 1, profitable: 1, active: 1 } });
    expect(r.parts.find((p) => p.key === "consistency")?.points).toBeCloseTo(2.5);
    expect(r.parts.find((p) => p.key === "drawdown")?.points).toBeCloseTo(2);
  });
    it("explains each part in a sentence", () => {
    for (const p of copyFit(base).parts) expect(p.sentence.length).toBeGreaterThan(10);
  });
});

describe("computeStats edge cases", () => {
  it("handles a wallet with no trades", () => {
    const s = computeStats([], flat(100), ASOF, "30d");
    expect(s).toMatchObject({ trades: 0, pnlUsd: 0, pnlPct: 0, winRate: null, maxDrawdown: 0, medianHoldSec: null, concentration: null, style: null });
    expect(computeCopyFit([], flat(100), ASOF).score).toBe(0);
  });
  it("handles one trade: an open position, no win rate", () => {
    const b = book({ NVDA: [[T0, 100], [ASOF - DAY, 110]] });
    const s = computeStats([trade({ time: ASOF - 5 * DAY, side: "buy", qty: 1, price: 100 })], b, ASOF, "30d");
    expect(s.trades).toBe(1);
    expect(s.pnlUsd).toBeCloseTo(10);
    expect(s.winRate).toBeNull();
    expect(s.closedPositions).toBe(0);
    expect(s.concentration).toBe(1);
  });
  it("handles all losses", () => {
    const b = book({ NVDA: [[T0, 100]] });
    const trades = Array.from({ length: 12 }, (_, i) => [
      trade({ time: ASOF - 25 * DAY + i * DAY, side: "buy", qty: 1, price: 100 }),
      trade({ time: ASOF - 25 * DAY + i * DAY + 2 * HOUR, side: "sell", qty: 1, price: 90 }),
    ]).flat();
    const s = computeStats(trades, b, ASOF, "30d");
    expect(s.winRate).toBe(0);
    expect(s.pnlUsd).toBeCloseTo(-120);
    expect(s.medianHoldSec).toBe(2 * HOUR);
    expect(s.style).toBe("Day");
  });
  it("handles only open positions", () => {
    const b = book({ NVDA: [[T0, 100]], TSLA: [[T0, 50]] });
    const s = computeStats(
      [trade({ time: ASOF - 10 * DAY, side: "buy", qty: 1, price: 100 }), trade({ time: ASOF - 9 * DAY, side: "buy", qty: 1, price: 50, ticker: "TSLA" })],
      b,
      ASOF,
      "all",
    );
    expect(s.closedPositions).toBe(0);
    expect(s.winRate).toBeNull();
    expect(s.medianHoldSec).toBeNull();
    expect(s.concentration).toBeCloseTo(2 / 3);
    expect(s.tickerCount).toBe(2);
  });
});

describe("duration", () => {
  it("reads naturally", () => {
    expect(duration(30)).toBe("under a minute");
    expect(duration(45 * 60)).toBe("45 min");
    expect(duration(5 * HOUR)).toBe("5 h");
    expect(duration(3 * DAY)).toBe("3 days");
    expect(duration(DAY)).toBe("1 day");
    expect(duration(3 * WEEK)).toBe("3 weeks");
    expect(duration(90 * DAY)).toBe("3 months");
  });
});
