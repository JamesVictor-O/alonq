import { describe as group, expect, it } from "vitest";
import { SKIP_REASONS, describe, isWeekend, type ActivityRow } from "./activity";

const WEDNESDAY = Date.UTC(2026, 10, 18, 16) / 1000; // 11:00 in New York
const SATURDAY = Date.UTC(2026, 10, 21, 16) / 1000;

const base: ActivityRow = {
  id: "1",
  vault: "0x0000000000000000000000000000000000000001",
  kind: "copied",
  tradeId: "7",
  leader: "0x0000000000000000000000000000000000000002",
  isBuy: true,
  token: "0x0000000000000000000000000000000000000003",
  symbol: "NVDA",
  tokenDecimals: 18,
  usdg: "25000000",
  tokens: "137816979051819184",
  feedPrice: "181430000",
  guardMode: "live",
  guardBps: null,
  deviationBps: null,
  latencyBlocks: 1,
  reason: null,
  floor: null,
  fee: null,
  leaderValue: "550000000",
  counterparty: null,
  received: null,
  originTx: "0xaaa",
  tx: "0xbbb",
  time: WEDNESDAY,
};

group("activity", () => {
  it("matches the contract's SkipReason order", () => {
    expect(SKIP_REASONS.indexOf("PriceGuard")).toBe(6);
    expect(SKIP_REASONS.indexOf("SellsOff")).toBe(15);
  });

  it("a copied buy: amount, stock, feed price and the price check", () => {
    const d = describe(base);
    expect(d.result).toBe("Copied: bought $25 NVDA at $181.43 · weekday price check");
    expect(d.leaderSize).toBe("$550");
  });

  it("a copied sell, with the fee", () => {
    const d = describe({ ...base, isBuy: false, usdg: "30100000", tokens: "120000000000000000", leaderValue: "500000000000000000", fee: "250000" });
    expect(d.result).toBe("Copied: sold 0.12 NVDA for $30.10 at $181.43 · weekday price check · fee $0.25");
    expect(d.leaderSize).toBe("sold 50%");
  });

  it("a weekday price-guard skip names how far off and the limit", () => {
    const d = describe({ ...base, kind: "skipped", reason: 6, guardMode: "live", guardBps: 100, deviationBps: 140 });
    expect(d.result).toBe("Skipped: price 1.4% from the real price (your limit 1%)");
  });

  it("a weekend price-guard skip compares to Friday's close", () => {
    expect(isWeekend(SATURDAY)).toBe(true);
    const d = describe({ ...base, kind: "skipped", reason: 6, guardMode: "held", guardBps: 200, deviationBps: 310, time: SATURDAY });
    expect(d.result).toBe("Skipped: weekend price 3.1% from Friday's close (your limit 2%)");
  });

  it("every other reason in plain words", () => {
    const skip = (reason: number, isBuy = true) => describe({ ...base, kind: "skipped", reason, isBuy }).result;
    expect(skip(9)).toBe("Skipped: market data paused for a corporate action");
    expect(skip(4)).toBe("Skipped: stock limit reached");
    expect(skip(5)).toBe("Skipped: not enough cash");
    expect(skip(10, false)).toBe("Skipped: you don't hold this stock");
    expect(skip(8)).toBe("Skipped: the network's sequencer was down, so prices couldn't be trusted");
    expect(skip(0)).toBe("Skipped");
  });

  it("a trade-size filter skip names the leader's trade and the filter", () => {
    const d = describe({ ...base, kind: "skipped", reason: 16, leaderValue: "12000000" }, "Ada", 50_000_000n);
    expect(d.result).toBe("Skipped: Ada's trade was $12, under your $50 filter");
  });

  it("a failed vault call is an execution-failed skip", () => {
    expect(describe({ ...base, kind: "failed", reason: 11 }).result).toBe("Skipped: the copy couldn't run (execution failed)");
  });

  it("a transfer is never copied", () => {
    const d = describe({ ...base, kind: "transfer", received: true, tx: null }, "Ada");
    expect(d.result).toBe("Not copied: Ada received NVDA by transfer, not a trade");
  });

  it("the stop-loss and closing", () => {
    expect(describe({ ...base, kind: "stop", usdg: "79000000", floor: "80000000" }).result).toBe("Stop-loss triggered: sold everything (value $79, below your $80 floor)");
    expect(describe({ ...base, kind: "closed", usdg: "101500000" }).result).toBe("Closed: sold everything and sent $101.50 to your wallet");
  });
});

group("stock safety and vault sales", () => {
  it("names the Trade Guard's new reasons, in the contract's order", () => {
    expect(SKIP_REASONS.slice(17)).toEqual(["TokenPaused", "ClosingOnly", "Halted", "MonitorStale", "MultiplierChange", "DailyLimit"]);
    const skip = (name: (typeof SKIP_REASONS)[number]) => describe({ ...base, kind: "skipped", reason: SKIP_REASONS.indexOf(name) }).result;
    expect(skip("ClosingOnly")).toBe("Skipped: this stock is closing-only: no new buys");
    expect(skip("Halted")).toBe("Skipped: trading in this stock is halted: no new buys");
    expect(skip("MonitorStale")).toMatch(/stock-safety check hasn't reported recently/);
    expect(skip("MultiplierChange")).toMatch(/split or dividend adjustment/);
    expect(skip("TokenPaused")).toMatch(/paused this Stock Token/);
  });

  it("a vault sale that couldn't run is not shown as a skipped copy", () => {
    const d = describe({ ...base, kind: "unsold", tradeId: null, isBuy: false, reason: SKIP_REASONS.indexOf("MultiplierChange"), leaderValue: null });
    expect(d.result).toBe("Couldn't sell: a share split or dividend adjustment is close, so the price can't be trusted yet");
    expect(d.result).not.toMatch(/^Skipped/);
    expect(d.leaderSize).toBeNull();
  });

  it("repeat tries are one row with a count, and say how the episode ended", () => {
    const row = { ...base, kind: "unsold" as const, tradeId: null, isBuy: false, reason: SKIP_REASONS.indexOf("TokenPaused"), leaderValue: null };
    expect(describe({ ...row, attempts: 1 }).result).toBe("Couldn't sell: the issuer paused this Stock Token, so it can't be traded");
    expect(describe({ ...row, attempts: 9 }).result).toMatch(/ · tried 9 times$/);
    expect(describe({ ...row, attempts: 9, resolution: "sold" }).result).toMatch(/ · tried 9 times · sold later$/);
    expect(describe({ ...row, attempts: 2, resolution: "withdrawn" }).result).toMatch(/ · you withdrew it$/);
    expect(describe({ ...row, attempts: 3, resolution: "reason_changed" }).result).toMatch(/ · then held up for another reason$/);
  });

  it("a token a close couldn't send stays in the vault", () => {
    const d = describe({ ...base, kind: "kept", tradeId: null, isBuy: null, tokens: "2000000000000000000" });
    expect(d.result).toMatch(/^Kept in your vault: 2 NVDA couldn't be sent \(the token is paused\)/);
  });
});
