import { describe, expect, it } from "vitest";
import type { TraderStats, Trade } from "./types";
import { riskNotes } from "./risk";
import { realizedByTrade } from "./stats";

const base: TraderStats = {
  period: "30d", from: 0, to: 1, trades: 40, capitalUsd: 10_000, pnlUsd: 500, pnlPct: 0.05, copiedPnlUsd: 480, copiedPnlPct: 0.048,
  copySkipped: 0, winRate: 0.6, closedPositions: 20, maxDrawdown: 0.05, medianHoldSec: 3 * 86_400, tradesPerWeek: 9, avgTradeUsd: 2_000, volumeUsd: 80_000,
  tickerCount: 4, topTickers: ["NVDA"], concentration: 0.3, liquidityImpact: 0.001, consistency: 0.6, historyDays: 120, firstTradeAt: 0, style: "Swing",
};

describe("riskNotes", () => {
  it("says nothing stands out for an ordinary wallet", () => {
    expect(riskNotes(base, [], 80)).toEqual(["Nothing in this period's numbers stands out as unusual risk."]);
  });
  it("calls out concentration, thin pools, skips, drawdown and fast holds", () => {
    const notes = riskNotes(
      { ...base, concentration: 0.62, liquidityImpact: 0.015, copySkipped: 12, maxDrawdown: 0.31, medianHoldSec: 600, pnlPct: 0.1, copiedPnlPct: 0.02 },
      [{ ticker: "NVDA", qty: 1, avgCost: 1, costBasis: 1, price: 1, value: 1, unrealizedUsd: 0, share: 0.62 }],
      80,
    );
    expect(notes).toContain("62% of this wallet sits in one stock, NVDA.");
    expect(notes).toContain("Trades often move thin pools, so copies may be skipped by your price limit.");
    expect(notes.some((n) => n.startsWith("12 of 40 trades"))).toBe(true);
    expect(notes.some((n) => n.startsWith("It fell 31%"))).toBe(true);
    expect(notes.some((n) => n.startsWith("Copies trail this wallet by 8 points"))).toBe(true);
    expect(notes.some((n) => n.startsWith("Holds for 10 min"))).toBe(true);
  });
  it("warns about a single trade and short histories", () => {
    expect(riskNotes({ ...base, trades: 1 }, [], 1)[0]).toBe("One trade so far. A single good trade isn't a track record.");
    expect(riskNotes({ ...base, historyDays: 12 }, [], 30)[0]).toBe("Only 12 days of history. Early numbers can be luck.");
  });
  it("is empty with no trades at all", () => {
    expect(riskNotes({ ...base, trades: 0, closedPositions: 0 }, [], 0)).toEqual([]);
  });
});

describe("realizedByTrade", () => {
  it("maps each sell to its realized PnL", () => {
    const t = (i: number, side: Trade["side"], qty: number, price: number): Trade => ({
      tx: `0x${String(i).padStart(64, "0")}`, logIndex: 0, block: i, time: i, ticker: "NVDA", side, qty, price, usd: qty * price, poolLiquidityUsd: 1, nextBlockPrice: price,
    });
    const m = realizedByTrade([t(1, "buy", 2, 100), t(2, "sell", 1, 130), t(3, "sell", 1, 90)]);
    expect([...m.values()]).toEqual([30, -10]);
  });
});
