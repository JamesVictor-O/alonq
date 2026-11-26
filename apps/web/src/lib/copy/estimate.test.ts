import { describe, expect, it } from "vitest";
import { estimateCopies, estimateSentence, suggestion, type EstimateRules, type PastTrade } from "./estimate";

const usd = (n: number) => BigInt(Math.round(n * 1e6));
const balanced: EstimateRules = {
  copyBps: 1000,
  maxPerTradeUsd: usd(25),
  maxPerStockBps: 4000,
  minTradeUsd: usd(5),
  minLeaderTradeUsd: 0n,
  followSells: true,
};
let t = 1_000;
const buy = (usdAmount: number, ticker = "NVDA", price = 100): PastTrade => ({ time: t++, ticker, side: "buy", qty: usdAmount / price, usd: usdAmount });
const sell = (qty: number, ticker = "NVDA", price = 100): PastTrade => ({ time: t++, ticker, side: "sell", qty, usd: qty * price });

describe("copy estimate", () => {
  it("counts buys whose 10% share reaches the $5 minimum", () => {
    const trades = [buy(200), buy(30, "TSLA"), buy(40, "AAPL"), buy(80, "META")];
    const e = estimateCopies(trades, balanced, usd(100));
    expect(e).toMatchObject({ total: 4, copied: 2, mainReason: "TooSmall" });
    expect(estimateSentence(e, "Solid Ermine", usd(100), balanced)).toBe(
      "With $100, about 2 of Solid Ermine's 4 trades last month would have been copied. The rest would be under your $5 minimum.",
    );
  });

  it("runs out of cash and per-stock room as the vault fills", () => {
    const trades = [buy(500), buy(500), buy(500)]; // $25 each, but 40% of $20 is $8
    const e = estimateCopies(trades, balanced, usd(20));
    expect(e.copied).toBe(1);
    expect(e.mainReason).toBe("StockLimit");
  });

  it("copies sells of what the vault holds, and counts the rest as not held", () => {
    const trades = [buy(100), sell(0.5), sell(1, "TSLA")];
    const e = estimateCopies(trades, balanced, usd(100));
    expect(e.copied).toBe(2); // the buy ($10), then selling everything (the half would leave $5... exactly: kept)
    expect(e.skipped.NotHeld).toBe(1);
  });

  it("applies the leader trade-size filter", () => {
    const e = estimateCopies([buy(60), buy(30), buy(20)], { ...balanced, minLeaderTradeUsd: usd(50) }, usd(100));
    expect(e).toMatchObject({ copied: 1, mainReason: "LeaderTradeSmall" });
  });

  it("recomputes when the rules change", () => {
    const trades = [buy(40), buy(40), buy(60)];
    expect(estimateCopies(trades, balanced, usd(100)).copied).toBe(1);
    expect(estimateCopies(trades, { ...balanced, minTradeUsd: usd(3) }, usd(100)).copied).toBe(3);
  });

  it("says so plainly when everything would copy, and nothing when there are no trades", () => {
    expect(estimateSentence(estimateCopies([buy(100)], balanced, usd(20)), "Ada", usd(20), balanced)).toBe(
      "With $20, about 1 of Ada's 1 trade last month would have been copied.",
    );
    expect(estimateSentence(estimateCopies([], balanced, usd(20)), "Ada", usd(20), balanced)).toBeNull();
  });
});

describe("suggestions", () => {
  it("suggests a lower minimum when the copies are too small", () => {
    const trades = [buy(40), buy(40), buy(40), buy(60)];
    expect(suggestion(trades, balanced, usd(100))).toBe("Lower the minimum to $4 to copy most of their trades.");
  });
  it("suggests more money when the per-stock room is what's missing", () => {
    const trades = [buy(500), buy(500, "TSLA"), buy(500, "AAPL")]; // 40% of a $10 vault is $4: under the $5 minimum
    expect(estimateCopies(trades, balanced, usd(10))).toMatchObject({ copied: 0, mainReason: "StockLimit" });
    expect(suggestion(trades, balanced, usd(10))).toBe("Add $10 more to copy most of their trades."); // $20: $8 per stock
  });
  it("says nothing when at least half would copy", () => {
    expect(suggestion([buy(200), buy(40)], balanced, usd(100))).toBeNull();
  });
});
