import { describe as group, expect, it } from "vitest";
import { SKIP_REASONS, describe, skipReasonText, type ActivityRow } from "./activity";

const base: ActivityRow = {
  id: "1",
  vault: "0x0000000000000000000000000000000000000001",
  leader: "0x0000000000000000000000000000000000000002",
  tradeId: "7",
  kind: "copied",
  isBuy: true,
  token: "0x0000000000000000000000000000000000000003",
  symbol: "NVDA",
  tokenDecimals: 18,
  usdg: "25000000",
  tokens: "113636363636363636",
  reason: null,
  floor: null,
  leaderValue: "550000000",
  time: 1,
  tx: "0xabc",
};

group("activity", () => {
  it("matches the contract's SkipReason order", () => {
    expect(SKIP_REASONS.indexOf("PriceBand")).toBe(5);
    expect(SKIP_REASONS.indexOf("SwapFailed")).toBe(10);
  });
  it("describes a copied buy with the leader's size", () => {
    expect(describe(base)).toEqual({ side: "Buy", stock: "NVDA", leaderSize: "$550.00", result: "Copied: bought $25.00 NVDA", tone: "copied" });
  });
  it("describes a copied sell and the share the leader sold", () => {
    const d = describe({ ...base, isBuy: false, usdg: "30100000", tokens: "120000000000000000", leaderValue: "500000000000000000" });
    expect(d.result).toBe("Copied: sold 0.12 NVDA for $30.10");
    expect(d.leaderSize).toBe("sold 50%");
  });
  it("gives each emitted skip reason in plain words", () => {
    const skip = (reason: number, isBuy = true) => describe({ ...base, kind: "skipped", reason, isBuy }).result;
    expect(skip(4)).toBe("Skipped: market closed");
    expect(skip(5)).toBe("Skipped: price was outside your price guard");
    expect(skip(6)).toBe("Skipped: stock limit reached");
    expect(skip(8)).toBe("Skipped: not enough cash");
    expect(skip(8, false)).toBe("Skipped: nothing of this stock to sell");
    expect(skip(1)).toBe("Skipped: vault paused");
  });
  it("shows a bare Skipped when there's no reason to give", () => {
    expect(describe({ ...base, kind: "skipped", reason: 0 }).result).toBe("Skipped");
    expect(skipReasonText(99, true)).toBeNull();
  });
  it("describes the stop-loss and closing", () => {
    expect(describe({ ...base, kind: "stop", usdg: "79000000", floor: "80000000" }).result).toBe(
      "Stop-loss triggered: sold everything (value $79.00, below your $80.00 floor)",
    );
    expect(describe({ ...base, kind: "closed", usdg: "101500000" }).result).toBe("Closed: sold everything and sent $101.50 to your wallet");
  });
});
