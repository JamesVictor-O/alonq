import { describe, expect, it } from "vitest";
import {
  checkAmount,
  copySize,
  fromRules,
  medianUsd,
  parseUsd,
  pctToBps,
  presetForm,
  presetOf,
  ruleErrors,
  ruleSentences,
  sameRules,
  stopFor,
  toRules,
  tradeExample,
  unitsToInput,
} from "./rules";

const usd = (n: number) => BigInt(Math.round(n * 1e6));
const MIN = usd(1);

describe("numbers", () => {
  it("parses dollar amounts to USDG units", () => {
    expect(parseUsd("100")).toBe(usd(100));
    expect(parseUsd("12.5")).toBe(usd(12.5));
    expect(parseUsd(".25")).toBe(usd(0.25));
    expect(parseUsd("0.000001")).toBe(1n);
    expect(parseUsd("1.0000001")).toBeNull();
    expect(parseUsd("-1")).toBeNull();
    expect(parseUsd("1e3")).toBeNull();
    expect(parseUsd("")).toBeNull();
  });
  it("prints units back without trailing zeros", () => {
    expect(unitsToInput(usd(25))).toBe("25");
    expect(unitsToInput(usd(12.5))).toBe("12.5");
    expect(unitsToInput(1n)).toBe("0.000001");
  });
  it("turns percentages into whole basis points only", () => {
    expect(pctToBps("10")).toBe(1000);
    expect(pctToBps("0.5")).toBe(50);
    expect(pctToBps("0.01")).toBe(1);
    expect(pctToBps("0.005")).toBeNaN();
    expect(pctToBps("x")).toBeNaN();
  });
});

describe("presets", () => {
  it("Balanced: 10%, $25 max, 1% guard, 40% per stock, stop at 80% of the deposit", () => {
    expect(toRules(presetForm("balanced", usd(100)))).toEqual({
      copyBps: 1000,
      maxPerTrade: usd(25),
      bandBps: 100,
      maxTokenBps: 4000,
      stopFloor: usd(80),
      closedMode: 0,
      closedBandBps: 0,
    });
  });
  it("Careful: 5%, $10 max, 0.5% guard, 25% per stock, stop at 85%", () => {
    expect(toRules(presetForm("careful", usd(200)))).toEqual({
      copyBps: 500,
      maxPerTrade: usd(10),
      bandBps: 50,
      maxTokenBps: 2500,
      stopFloor: usd(170),
      closedMode: 0,
      closedBandBps: 0,
    });
  });
  it("rounds the stop-loss down to whole cents", () => {
    expect(stopFor(usd(33.33), 0.8)).toBe(usd(26.66));
  });
  it("recognises a preset, and switches to Custom when any field changes", () => {
    const f = presetForm("balanced", usd(100));
    expect(presetOf(f, usd(100))).toBe("balanced");
    expect(presetOf({ ...f, copyPct: "10.0" }, usd(100))).toBe("balanced");
    expect(presetOf({ ...f, guardPct: "2" }, usd(100))).toBe("custom");
    expect(presetOf({ ...f, stopUsd: "70" }, usd(100))).toBe("custom");
    expect(presetOf(presetForm("careful", usd(100)), usd(100))).toBe("careful");
  });
  it("the market-closed choice doesn't change which preset matches", () => {
    expect(presetOf({ ...presetForm("balanced", usd(100)), skipClosed: false }, usd(100))).toBe("balanced");
  });
});

describe("validation", () => {
  const ok = presetForm("balanced", usd(100));
  it("accepts the presets", () => {
    expect(ruleErrors(ok, usd(100), MIN)).toEqual({});
    expect(ruleErrors(presetForm("careful", usd(100)), usd(100), MIN)).toEqual({});
  });
  it("mirrors RulesLib.validate", () => {
    expect(ruleErrors({ ...ok, copyPct: "0" }, usd(100), MIN).copyPct).toBeDefined();
    expect(ruleErrors({ ...ok, copyPct: "101" }, usd(100), MIN).copyPct).toBeDefined();
    expect(ruleErrors({ ...ok, guardPct: "0" }, usd(100), MIN).guardPct).toBeDefined();
    expect(ruleErrors({ ...ok, guardPct: "5.01" }, usd(100), MIN).guardPct).toBeDefined();
    expect(ruleErrors({ ...ok, guardPct: "5" }, usd(100), MIN).guardPct).toBeUndefined();
    expect(ruleErrors({ ...ok, stockPct: "0" }, usd(100), MIN).stockPct).toBeDefined();
    expect(ruleErrors({ ...ok, maxPerTrade: "0" }, usd(100), MIN).maxPerTrade).toBeDefined();
  });
  it("needs the cap to reach the vault's minimum trade", () => {
    expect(ruleErrors({ ...ok, maxPerTrade: "0.5" }, usd(100), MIN).maxPerTrade).toMatch(/smallest trade is \$1/);
  });
  it("keeps the stop-loss below the deposit, and allows 0 for none", () => {
    expect(ruleErrors({ ...ok, stopUsd: "100" }, usd(100), MIN).stopUsd).toMatch(/below the \$100/);
    expect(ruleErrors({ ...ok, stopUsd: "0" }, usd(100), MIN).stopUsd).toBeUndefined();
    expect(ruleErrors({ ...ok, stopUsd: "" }, usd(100), MIN).stopUsd).toBeDefined();
  });
});

describe("amount", () => {
  it("must be more than 0, at least the minimum trade, and within the balance", () => {
    expect(checkAmount("", usd(50), MIN).error).toBe("Enter an amount.");
    expect(checkAmount("0", usd(50), MIN).error).toMatch(/more than \$0/);
    expect(checkAmount("0.5", usd(50), MIN).error).toMatch(/smallest vault is \$1/);
    expect(checkAmount("60", usd(50), MIN).error).toMatch(/more than the \$50 USDG/);
    expect(checkAmount("50", usd(50), MIN)).toEqual({ units: usd(50), error: null });
    expect(checkAmount("1.1234567", usd(50), MIN).error).toMatch(/6 decimals/);
  });
  it("doesn't judge the balance before it has loaded", () => {
    expect(checkAmount("60", undefined, MIN).error).toBeNull();
  });
});

describe("mapping", () => {
  it("round-trips through the struct", () => {
    const f = { ...presetForm("careful", usd(100)), skipClosed: false };
    const r = toRules(f);
    expect(fromRules(r)).toEqual(f);
    expect(sameRules(toRules(fromRules(r)), r)).toBe(true);
  });
  it("copies while closed with a tighter band, never wider than the guard", () => {
    expect(toRules({ ...presetForm("balanced", usd(100)), skipClosed: false })).toMatchObject({ closedMode: 1, closedBandBps: 50 });
    expect(toRules({ ...presetForm("balanced", usd(100)), guardPct: "0.3", skipClosed: false })).toMatchObject({ closedMode: 1, closedBandBps: 30 });
  });
});

describe("examples", () => {
  const r = toRules(presetForm("balanced", usd(100)));
  it("sizes a copy like the vault: share, then cap, then cash", () => {
    expect(copySize(r, 120, usd(100), MIN)).toEqual({ units: usd(12), capped: false, tooSmall: false });
    expect(copySize(r, 384, usd(100), MIN)).toEqual({ units: usd(25), capped: true, tooSmall: false });
    expect(copySize(r, 384, usd(5), MIN)).toEqual({ units: usd(5), capped: true, tooSmall: false });
    expect(copySize(r, 5, usd(100), MIN)).toEqual({ units: usd(0.5), capped: false, tooSmall: true });
  });
  it("takes the median trade size", () => {
    expect(medianUsd([10, 300, 40])).toBe(40);
    expect(medianUsd([10, 20, 30, 40])).toBe(25);
    expect(medianUsd([])).toBeNull();
  });
  it("writes the live example", () => {
    const f = presetForm("balanced", usd(100));
    expect(tradeExample(f, "Solid Ermine", 384, "COIN", usd(100), MIN)).toBe("If Solid Ermine buys $384 of COIN, you buy $25 (your cap).");
    expect(tradeExample(f, "Solid Ermine", 120, "COIN", usd(100), MIN)).toBe("If Solid Ermine buys $120 of COIN, you buy $12.");
    expect(tradeExample(f, "Solid Ermine", 5, null, usd(100), MIN)).toMatch(/under the \$1 minimum/);
    expect(tradeExample(f, "Solid Ermine", null, "COIN", usd(100), MIN)).toBeNull();
  });
});

describe("sentences", () => {
  it("reads the rules back", () => {
    expect(ruleSentences(toRules(presetForm("balanced", usd(100))))).toEqual([
      "Copy 10% of each trade, up to $25 per trade.",
      "Skip if the price is more than 1% from the stock's real price.",
      "At most 40% of the vault in one stock.",
      "Sell everything and stop if the vault falls below $80.",
      "Skip trades while the stock market is closed.",
    ]);
  });
});
