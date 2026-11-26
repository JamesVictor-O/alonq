import { describe, expect, it } from "vitest";
import {
  checkAmount,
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
const MIN = usd(5);

describe("numbers", () => {
  it("parses dollar amounts to USDG units", () => {
    expect(parseUsd("100")).toBe(usd(100));
    expect(parseUsd("12.5")).toBe(usd(12.5));
    expect(parseUsd(".25")).toBe(usd(0.25));
    expect(parseUsd("1.0000001")).toBeNull();
    expect(parseUsd("-1")).toBeNull();
    expect(parseUsd("")).toBeNull();
  });
  it("prints units back without trailing zeros", () => {
    expect(unitsToInput(usd(25))).toBe("25");
    expect(unitsToInput(usd(12.5))).toBe("12.5");
  });
  it("turns percentages into whole basis points only", () => {
    expect(pctToBps("1.5")).toBe(150);
    expect(pctToBps("0.005")).toBeNaN();
  });
});

describe("presets", () => {
  it("Balanced: 10%, $25, 1% weekday / 2% off-hours, 40% per stock, stop at 80%, $5 minimum", () => {
    expect(toRules(presetForm("balanced", usd(100)))).toEqual({
      copyBps: 1000,
      maxPerStockBps: 4000,
      weekdayGuardBps: 100,
      offHoursGuardBps: 200,
      followSells: true,
      maxPerTradeUsd: usd(25),
      stopLossFloorUsd: usd(80),
      minTradeUsd: usd(5),
      minLeaderTradeUsd: 0n,
    });
  });
  it("Careful: 5%, $10, 0.5% / 1.5%, 25% per stock, stop at 85%", () => {
    expect(toRules(presetForm("careful", usd(200)))).toMatchObject({
      copyBps: 500,
      maxPerStockBps: 2500,
      weekdayGuardBps: 50,
      offHoursGuardBps: 150,
      maxPerTradeUsd: usd(10),
      stopLossFloorUsd: usd(170),
    });
  });
  it("rounds the stop-loss down to whole cents", () => {
    expect(stopFor(usd(33.33), 0.8)).toBe(usd(26.66));
  });
  it("recognises a preset, and switches to Custom when any field changes", () => {
    const f = presetForm("balanced", usd(100));
    expect(presetOf(f, usd(100))).toBe("balanced");
    expect(presetOf({ ...f, offHoursGuardPct: "3" }, usd(100))).toBe("custom");
    expect(presetOf({ ...f, minTradeUsd: "10" }, usd(100))).toBe("balanced"); // the minimum isn't a preset value
  });
});

describe("leader trade-size filter", () => {
  it("is off in the presets, and setting it makes the preset Custom", () => {
    const f = presetForm("balanced", usd(100));
    expect(f.minLeaderTradeUsd).toBe("0");
    expect(presetOf({ ...f, minLeaderTradeUsd: "50" }, usd(100))).toBe("custom");
    expect(toRules({ ...f, minLeaderTradeUsd: "50" }).minLeaderTradeUsd).toBe(usd(50));
  });
  it("shows in the sentences only when on, and in the live example", () => {
    const f = { ...presetForm("balanced", usd(100)), minLeaderTradeUsd: "50" };
    expect(ruleSentences(toRules(f))).toContain("Only copy trades where the leader spends at least $50.");
    expect(ruleSentences(toRules(presetForm("balanced", usd(100))))).not.toContain("Only copy trades where the leader spends at least $0.");
    expect(tradeExample(f, "Ada", 40, "NVDA", usd(100))).toBe("If Ada buys $40 of NVDA, that's under your $50 filter, so that trade is skipped.");
  });
  it("needs a dollar amount", () => {
    expect(ruleErrors({ ...presetForm("balanced", usd(100)), minLeaderTradeUsd: "" }, usd(100)).minLeaderTradeUsd).toBeDefined();
  });
});

describe("validation", () => {
  const ok = presetForm("balanced", usd(100));
  it("accepts the presets", () => {
    expect(ruleErrors(ok, usd(100))).toEqual({});
    expect(ruleErrors(presetForm("careful", usd(100)), usd(100))).toEqual({});
  });
  it("caps both price checks at 5%", () => {
    expect(ruleErrors({ ...ok, weekdayGuardPct: "5.01" }, usd(100)).weekdayGuardPct).toBeDefined();
    expect(ruleErrors({ ...ok, offHoursGuardPct: "6" }, usd(100)).offHoursGuardPct).toBeDefined();
    expect(ruleErrors({ ...ok, offHoursGuardPct: "5" }, usd(100)).offHoursGuardPct).toBeUndefined();
    expect(ruleErrors({ ...ok, weekdayGuardPct: "0" }, usd(100)).weekdayGuardPct).toBeDefined();
  });
  it("needs a minimum above $0 and a cap at least that big", () => {
    expect(ruleErrors({ ...ok, minTradeUsd: "0" }, usd(100)).minTradeUsd).toBeDefined();
    expect(ruleErrors({ ...ok, minTradeUsd: "30" }, usd(100)).maxPerTrade).toMatch(/at least your \$30 minimum/);
  });
  it("keeps the stop-loss below the deposit, 0 for none", () => {
    expect(ruleErrors({ ...ok, stopUsd: "100" }, usd(100)).stopUsd).toMatch(/below the \$100/);
    expect(ruleErrors({ ...ok, stopUsd: "0" }, usd(100)).stopUsd).toBeUndefined();
  });
});

describe("amount", () => {
  it("must be more than 0, at least the minimum copy, and within the balance", () => {
    expect(checkAmount("", usd(50), MIN).error).toBe("Enter an amount.");
    expect(checkAmount("0", usd(50), MIN).error).toMatch(/more than \$0/);
    expect(checkAmount("4", usd(50), MIN).error).toMatch(/smallest vault is \$5/);
    expect(checkAmount("60", usd(50), MIN).error).toMatch(/more than the \$50 USDG/);
    expect(checkAmount("50", usd(50), MIN)).toEqual({ units: usd(50), error: null });
  });
});

describe("mapping", () => {
  it("round-trips through the struct, keeping followSells", () => {
    const f = { ...presetForm("careful", usd(100)), followSells: false };
    const r = toRules(f);
    expect(fromRules(r)).toEqual(f);
    expect(sameRules(toRules(fromRules(r)), r)).toBe(true);
  });
});

describe("examples", () => {
  const f = presetForm("balanced", usd(100));
  it("uses the engine's sizing", () => {
    expect(tradeExample(f, "Solid Ermine", 384, "COIN", usd(100))).toBe("If Solid Ermine buys $384 of COIN, you buy $25 (your cap).");
    expect(tradeExample(f, "Solid Ermine", 120, "COIN", usd(100))).toBe("If Solid Ermine buys $120 of COIN, you buy $12.");
    expect(tradeExample(f, "Solid Ermine", 40, null, usd(100))).toMatch(/under your \$5 minimum/);
    expect(tradeExample(f, "Solid Ermine", null, "COIN", usd(100))).toBeNull();
  });
  it("respects the per-stock limit on a small vault", () => {
    expect(tradeExample(f, "Ada", 1000, "NVDA", usd(20))).toBe("If Ada buys $1,000 of NVDA, you buy $8."); // 40% of $20
    expect(tradeExample(f, "Ada", 1000, "NVDA", usd(10))).toMatch(/limits leave less than your \$5 minimum/); // room $4
  });
  it("takes the median trade size", () => {
    expect(medianUsd([10, 300, 40])).toBe(40);
    expect(medianUsd([])).toBeNull();
  });
});

describe("sentences", () => {
  it("reads the rules back", () => {
    expect(ruleSentences(toRules(presetForm("balanced", usd(100))))).toEqual([
      "Copy 10% of each trade, up to $25 per trade.",
      "On weekdays, skip if the price is more than 1% from the stock's real price.",
      "On weekends and overnight, compare to the last real price and skip beyond 2%.",
      "At most 40% of the vault in one stock.",
      "Skip copies smaller than $5.",
      "Sell everything and stop if the vault falls below $80.",
      "When the leader sells, sell the same share of your position.",
    ]);
  });
});
