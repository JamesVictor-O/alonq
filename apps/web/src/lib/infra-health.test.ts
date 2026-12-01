import { describe, expect, it } from "vitest";
import { MIN_EXECUTOR, MIN_REACTIVE, PENDING_SEC, QUIET_SEC, STALE_SEC, assess, type Execution, type HealthInput } from "./infra-health";

const NOW = 1_800_000_000;
const funded = { balance: MIN_REACTIVE * 10n, debt: 0n };
const execFunded = { balance: MIN_EXECUTOR * 10n, debt: 0n };
const exec = (o: Partial<Execution> = {}): Execution => ({
  indexedThrough: NOW - 30,
  lastTradeAt: NOW - 600,
  lastSweepAt: NOW - 3600,
  failedCopies24h: 0,
  duplicates: 0,
  pendingBatches: [],
  ...o,
});
const input = (o: Partial<HealthInput> = {}): HealthInput => ({ executor: execFunded, reactive: funded, execution: exec(), now: NOW, ...o });
const item = (h: ReturnType<typeof assess>, key: string) => h.items.find((i) => i.key === key)!;

describe("automation health", () => {
  it("everything funded and recent is healthy", () => {
    const h = assess(input());
    expect(h.status).toBe("healthy");
    expect(h.copyingStopped).toBe(false);
    expect(item(h, "last-callback").value).toBe("10 min ago");
  });

  it("any debt means copying has stopped, on either chain", () => {
    for (const o of [{ reactive: { ...funded, debt: 1n } }, { executor: { ...execFunded, debt: 5n } }]) {
      const h = assess(input(o));
      expect(h.status).toBe("down");
      expect(h.copyingStopped).toBe(true);
    }
  });

  it("an unreadable balance is unknown, never zero and never fine", () => {
    const h = assess(input({ reactive: null }));
    expect(h.status).toBe("unknown");
    expect(h.copyingStopped).toBe(false);
    expect(item(h, "reactive").value).toBe("Couldn't be read");
    expect(assess(input({ execution: null })).status).toBe("unknown");
  });

  it("a zero balance is shown as zero, at risk rather than stopped", () => {
    const h = assess(input({ executor: { balance: 0n, debt: 0n } }));
    expect(item(h, "executor-balance").value).toBe("0 ETH");
    expect(item(h, "executor-balance").state).toBe("warn");
    expect(h.status).toBe("degraded");
  });

  it("stale indexer data makes the callback figures unknown", () => {
    const h = assess(input({ execution: exec({ indexedThrough: NOW - STALE_SEC - 1 }) }));
    expect(item(h, "indexed").state).toBe("unknown");
    expect(item(h, "last-callback").state).toBe("unknown");
    expect(h.status).toBe("unknown");
  });

  it("a batch waiting too long, failed copies or a quiet engine are warnings", () => {
    expect(assess(input({ execution: exec({ pendingBatches: [{ tradeId: "7", cursor: "4", since: NOW - PENDING_SEC - 1 }] }) })).status).toBe("degraded");
    expect(assess(input({ execution: exec({ pendingBatches: [{ tradeId: "7", cursor: "4", since: NOW - 60 }] }) })).status).toBe("healthy");
    expect(assess(input({ execution: exec({ failedCopies24h: 2 }) })).status).toBe("degraded");
    expect(assess(input({ execution: exec({ lastTradeAt: NOW - QUIET_SEC - 1, lastSweepAt: null }) })).status).toBe("degraded");
  });

  it("no callbacks yet is reported as such", () => {
    expect(item(assess(input({ execution: exec({ lastTradeAt: null, lastSweepAt: null }) })), "last-callback").value).toBe("None yet");
  });

  it("flags what users are told: unverified when anything is unknown, delayed when copies are late", () => {
    expect(assess(input({ reactive: null })).unverified).toBe(true);
    expect(assess(input()).unverified).toBe(false);
    const late = assess(input({ execution: exec({ pendingBatches: [{ tradeId: "7", cursor: "4", since: NOW - PENDING_SEC - 1 }] }) }));
    expect(late.delayed).toBe(true);
    expect(assess(input({ execution: exec({ failedCopies24h: 3 }) })).delayed).toBe(false); // a vault's own failure
    expect(assess(input({ executor: { balance: 0n, debt: 0n } })).delayed).toBe(false); // low funds aren't late copies yet
  });

  it("known stopped wins over unknown", () => {
    expect(assess(input({ reactive: { ...funded, debt: 1n }, execution: null })).status).toBe("down");
  });
});
