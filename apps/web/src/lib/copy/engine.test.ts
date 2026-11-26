import { describe, expect, it } from "vitest";
import { buyPasses, buySize, deviationBps, guardMode, lastOpenBefore, weekendClosed, minTokensOut, minUsdOut, sellAmount, sellPasses, soldFraction, value } from "./engine";

/** The same scenarios as contracts/test (AlonqVault.t.sol, AlonqExecutor.t.sol, Integration.t.sol). */
const NVDA = 181_400_000n; // $181.40 in USDG units
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const e18 = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
const balanced = { copyBps: 1000, maxPerTradeUsd: usd(25), maxPerStockBps: 4000, minTradeUsd: usd(5) };
const fresh = { value: usd(100), inStock: 0n, cash: usd(100) };

describe("weekend", () => {
  // The same New York (EST) timestamps as contracts/test/PriceGuard.t.sol.
  it("is Friday 20:00 to Sunday 20:00 in New York", () => {
    expect(weekendClosed(1_795_021_200)).toBe(false); // Wednesday noon
    expect(weekendClosed(1_795_222_740)).toBe(false); // Friday 19:59
    expect(weekendClosed(1_795_222_800)).toBe(true); // Friday 20:00
    expect(weekendClosed(1_795_280_400)).toBe(true); // Saturday noon
    expect(weekendClosed(1_795_395_540)).toBe(true); // Sunday 19:59
    expect(weekendClosed(1_795_395_600)).toBe(false); // Sunday 20:00
  });
  it("a held weekend price comes from before Friday 20:00", () => {
    expect(weekendClosed(lastOpenBefore(1_795_280_400))).toBe(false);
    expect(lastOpenBefore(1_795_280_400)).toBeLessThan(1_795_222_800);
  });
  it("on the weekend even a fresh price is held; beyond 72 hours it's stale", () => {
    expect(guardMode(60, 3600, 72 * 3600, true)).toBe("held");
    expect(guardMode(5 * 3600, 8 * 3600, 72 * 3600, false)).toBe("live");
    expect(guardMode(73 * 3600, 86_400, 72 * 3600, true)).toBeNull();
  });
});

describe("guard mode", () => {
  it("LIVE within an hour, HELD to 72 hours, then stale", () => {
    expect(guardMode(0)).toBe("live");
    expect(guardMode(3600)).toBe("live");
    expect(guardMode(30 * 3600)).toBe("held");
    expect(guardMode(72 * 3600)).toBe("held");
    expect(guardMode(73 * 3600)).toBeNull();
  });
});

describe("price guard", () => {
  it("rejects a pool pushed 0.8% when the guard is 0.5%, accepts it at 1%", () => {
    const pool = (NVDA * 10_080n) / 10_000n;
    const size = usd(20);
    const got = (size * 10n ** 18n) / pool;
    expect(got < minTokensOut(size, NVDA, 18, 50)).toBe(true);
    expect(got >= minTokensOut(size, NVDA, 18, 100)).toBe(true);
    expect(Number(deviationBps(minTokensOut(size, NVDA, 18, 0), got))).toBeCloseTo(79, 0);
  });
  it("rejects a 4.5x weekend spike in HELD mode (2%)", () => {
    expect(buyPasses(181.4 * 4.5, 181.4, 200)).toBe(false);
    expect(buyPasses(181.4 * 1.015, 181.4, 200)).toBe(true);
    expect(buyPasses(181.4 * 1.015, 181.4, 100)).toBe(false);
  });
  it("sells keep at least price × (1 − guard)", () => {
    expect(minUsdOut(e18(1), NVDA, 18, 100)).toBe((NVDA * 9_900n) / 10_000n);
    expect(sellPasses(181.4 * 0.995, 181.4, 100)).toBe(true);
    expect(sellPasses(181.4 * 0.98, 181.4, 100)).toBe(false);
  });
});

describe("buy sizing", () => {
  it("copies the share of the leader's USD trade", () => {
    expect(buySize(balanced, usd(200), fresh)).toEqual({ size: usd(20), skip: null });
  });
  it("caps per trade", () => {
    expect(buySize(balanced, usd(1_000), fresh)).toEqual({ size: usd(25), skip: null });
  });
  it("names the constraint that made it too small", () => {
    expect(buySize(balanced, usd(40), fresh).skip).toBe("TooSmall");
    expect(buySize({ ...balanced, maxPerTradeUsd: usd(3) }, usd(200), fresh).skip).toBe("PerTradeCap");
    expect(buySize({ ...balanced, maxPerStockBps: 3000 }, usd(250), { ...fresh, inStock: usd(28) }).skip).toBe("StockLimit");
    expect(buySize(balanced, usd(200), { ...fresh, cash: usd(3) }).skip).toBe("NoCash");
  });
  it("shrinks to the per-stock room or the cash when that's still above the minimum", () => {
    expect(buySize({ ...balanced, maxPerStockBps: 3000, maxPerTradeUsd: usd(100) }, usd(250), { ...fresh, inStock: usd(25) }).size).toBe(usd(5));
    expect(buySize({ ...balanced, maxPerStockBps: 10_000 }, usd(1_000), { ...fresh, cash: usd(10) }).size).toBe(usd(10));
  });
  it("skips leader buys under the trade-size filter (contract: LeaderTradeSmall)", () => {
    const filtered = { ...balanced, minLeaderTradeUsd: usd(50) };
    expect(buySize(filtered, usd(49.99), fresh).skip).toBe("LeaderTradeSmall");
    expect(buySize(filtered, usd(50), fresh)).toEqual({ size: usd(5), skip: null });
    expect(buySize(balanced, usd(60), fresh).skip).toBeNull(); // off by default
  });
  it("reserves the fee from the cash", () => {
    expect(buySize({ ...balanced, maxPerStockBps: 10_000 }, usd(1_000), { ...fresh, cash: usd(10), fee: usd(0.25) }).size).toBe(usd(9.75));
  });
  it("a WETH-paid buy is sized from its USD value at the feed price", () => {
    expect(buySize(balanced, value(e18(1), NVDA, 18), fresh).size).toBe(usd(18.14));
  });
});

describe("sells", () => {
  const held = (usd(25) * 10n ** 18n) / NVDA;
  it("sells the leader's fraction, from their balance after the sale", () => {
    expect(soldFraction(e18(1), e18(3))).toBe(WAD_QUARTER);
    expect(sellAmount(held, e18(0.5), NVDA, 18, usd(5)).amount).toBe(held / 2n);
  });
  it("a split doesn't change the raw maths", () => {
    // 2-for-1: the feed halves, the raw balance stays; the same fraction sells the same raw amount.
    expect(sellAmount(held, e18(0.5), NVDA / 2n, 18, usd(5)).amount).toBe(held / 2n);
  });
  it("sells everything rather than leave dust, skips a sale that's too small", () => {
    expect(sellAmount(held, e18(0.9), NVDA, 18, usd(5))).toEqual({ amount: held, skip: null });
    expect(sellAmount(held, e18(0.1), NVDA, 18, usd(5)).skip).toBe("TooSmall");
    expect(sellAmount(0n, e18(0.5), NVDA, 18, usd(5)).skip).toBe("NotHeld");
  });
});

const WAD_QUARTER = 25n * 10n ** 16n;
