import { describe, expect, it } from "vitest";
import { onBlockedSale, saleKey } from "./unsold";

describe("blocked-sale episodes", () => {
  it("the first blocked try opens a row", () => {
    expect(onBlockedSale(null, 21)).toBe("open");
  });

  it("the same reason again extends it: one row, not one per sweep", () => {
    expect(onBlockedSale({ activityId: "0xa-1", reason: 21 }, 21)).toBe("extend");
  });

  it("a different reason closes it and opens another", () => {
    expect(onBlockedSale({ activityId: "0xa-1", reason: 21 }, 6)).toBe("supersede");
  });

  it("keys ignore address case", () => {
    expect(saleKey("0xAbC", "0xDeF")).toBe(saleKey("0xabc", "0xdef"));
  });
});

import { isAfter, step, type SaleEvent, type SaleState } from "./unsold";

/** Run events through the rule the way the indexer does, keeping the rows it would write. */
function run(events: SaleEvent[]) {
  let state: SaleState = null;
  const rows = new Map<string, { attempts: number; resolution: string | null }>();
  for (const ev of events) {
    const { effect, next } = step(state, ev);
    if (effect.kind === "extend") rows.get(effect.activityId)!.attempts++;
    if (effect.kind === "open") {
      if (effect.close) rows.get(effect.close)!.resolution ??= "reason_changed";
      rows.set(effect.activityId, { attempts: 1, resolution: null });
    }
    if (effect.kind === "resolve" && effect.activityId) rows.get(effect.activityId)!.resolution ??= effect.how;
    if (effect.kind !== "ignore") state = next;
  }
  return { rows, state };
}
const at = (block: number, logIndex = 0) => ({ block: BigInt(block), logIndex });
const blocked = (block: number, reason = 21, logIndex = 0): SaleEvent => ({ kind: "blocked", id: `tx${block}-${logIndex}`, reason, at: at(block, logIndex) });
const sold = (block: number, logIndex = 0): SaleEvent => ({ kind: "resolved", how: "sold", at: at(block, logIndex) });

describe("episode rule under real event sequences", () => {
  it("a sale blocked every sweep for days is one row with every try counted", () => {
    const { rows } = run([blocked(10), blocked(20), blocked(30), blocked(40)]);
    expect([...rows.values()]).toEqual([{ attempts: 4, resolution: null }]);
  });

  it("a replayed event never adds a try or a row", () => {
    const { rows } = run([blocked(10), blocked(20), blocked(20), blocked(10)]);
    expect([...rows.values()]).toEqual([{ attempts: 2, resolution: null }]);
  });

  it("an older event arriving after a newer one is ignored", () => {
    const { rows, state } = run([blocked(10), sold(30), blocked(20)]);
    expect([...rows.values()]).toEqual([{ attempts: 1, resolution: "sold" }]);
    expect(state).toMatchObject({ activityId: null });
  });

  it("a replayed sale doesn't resolve the next episode", () => {
    const { rows } = run([blocked(10), sold(20), blocked(30), sold(20)]);
    expect(rows.get("tx10-0")).toEqual({ attempts: 1, resolution: "sold" });
    expect(rows.get("tx30-0")).toEqual({ attempts: 1, resolution: null });
  });

  it("a different reason closes the episode and opens another; returning to the first reason opens a third", () => {
    const { rows } = run([blocked(10, 21), blocked(20, 21), blocked(30, 6), blocked(40, 21)]);
    expect(rows.get("tx10-0")).toEqual({ attempts: 2, resolution: "reason_changed" });
    expect(rows.get("tx30-0")).toEqual({ attempts: 1, resolution: "reason_changed" });
    expect(rows.get("tx40-0")).toEqual({ attempts: 1, resolution: null });
  });

  it("a sale with nothing blocked opens nothing; a block after a sale opens a fresh episode", () => {
    expect(run([sold(5)]).rows.size).toBe(0);
    const { rows } = run([blocked(10), sold(20), blocked(30)]);
    expect(rows.size).toBe(2);
    expect(rows.get("tx30-0")?.resolution).toBeNull();
  });

  it("events in one transaction apply in log order: a close's failed sale, then its hand-over", () => {
    const { rows } = run([blocked(50, 17, 3), { kind: "resolved", how: "withdrawn", at: at(50, 5) }]);
    expect(rows.get("tx50-3")).toEqual({ attempts: 1, resolution: "withdrawn" });
    // Out of order (Ponder doesn't do this, but the rule holds anyway): the earlier failed sale opens nothing.
    const late = run([{ kind: "resolved", how: "withdrawn", at: at(50, 5) }, blocked(50, 17, 3)]);
    expect(late.rows.size).toBe(0);
  });

  it("isAfter orders by block, then log index", () => {
    expect(isAfter(null, at(1))).toBe(true);
    expect(isAfter(at(5, 2), at(5, 3))).toBe(true);
    expect(isAfter(at(5, 2), at(5, 2))).toBe(false);
    expect(isAfter(at(5, 2), at(4, 9))).toBe(false);
  });
});
