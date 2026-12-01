/**
 * Whether ALONQ's automation can run copies, from what can be read: each contract's funding and debt (both onchain:
 * AlonqExecutor.funding() on the destination chain, AlonqReactive.funding() on Reactive Network) and the executor's
 * recent callbacks (from the indexer). Read-only and separate from any vault: it changes nothing, it only reports.
 *
 * Any debt stops execution (Reactive won't run react() or deliver callbacks while a contract owes). A value that
 * couldn't be read is "unknown", never treated as zero or as fine.
 */

export type Funding = { balance: bigint; debt: bigint };
export type Execution = {
  indexedThrough: number | null;
  lastTradeAt: number | null;
  lastSweepAt: number | null;
  failedCopies24h: number;
  duplicates: number;
  pendingBatches: { tradeId: string; cursor: string; since: number }[];
};
/** `null`: couldn't be read. */
export type HealthInput = { executor: Funding | null; reactive: Funding | null; execution: Execution | null; now: number };

export type ItemState = "ok" | "warn" | "bad" | "unknown";
export type HealthItem = { key: string; label: string; value: string; state: ItemState; note?: string };
export type Health = {
  /** down: copying is known to be stopped; unknown: something couldn't be read; degraded: at risk or slow. */
  status: "healthy" | "degraded" | "unknown" | "down";
  /** True only when it's known that no copy can run. */
  copyingStopped: boolean;
  /** Something needed to judge it couldn't be read, or is stale: copying can't be confirmed. */
  unverified: boolean;
  /** Copies are late: a batch has waited too long, or the engine has been quiet for hours. */
  delayed: boolean;
  items: HealthItem[];
};

/** Same thresholds as scripts/check-reactive-funding.ts. */
export const MIN_EXECUTOR = 1_000_000_000_000_000n; // 0.001 ETH
export const MIN_REACTIVE = 100_000_000_000_000_000n; // 0.1 REACT
/** Indexer data older than this is stale. */
export const STALE_SEC = 15 * 60;
/** A batch the executor asked for that hasn't run in this long is stuck. */
export const PENDING_SEC = 10 * 60;
/** No callback at all for this long: the cron sweep (every ~3 hours) has stopped too. */
export const QUIET_SEC = 12 * 60 * 60;

const eth = (wei: bigint) => {
  const s = (Number(wei) / 1e18).toFixed(4);
  return s.replace(/\.?0+$/, "") || "0";
};
export const ago = (sec: number) =>
  sec < 90 ? `${Math.max(0, Math.round(sec))}s ago` : sec < 5400 ? `${Math.round(sec / 60)} min ago` : sec < 172_800 ? `${Math.round(sec / 3600)} h ago` : `${Math.round(sec / 86_400)} days ago`;

function funding(key: string, label: string, f: Funding | null, min: bigint, unit: string): HealthItem[] {
  if (!f) return [{ key, label: `${label} funding`, value: "Couldn't be read", state: "unknown" }];
  const items: HealthItem[] = [];
  if (f.debt > 0n) {
    items.push({ key: `${key}-debt`, label: `${label} debt`, value: `${eth(f.debt)} ${unit}`, state: "bad", note: "Execution stops until it's paid (send funds, then coverDebt())." });
  } else {
    items.push({ key: `${key}-debt`, label: `${label} debt`, value: "None", state: "ok" });
  }
  items.push({
    key: `${key}-balance`,
    label: `${label} balance`,
    value: `${eth(f.balance)} ${unit}`,
    state: f.balance < min ? "warn" : "ok",
    note: f.balance < min ? `Below ${eth(min)} ${unit}: top it up before callbacks run it into debt.` : undefined,
  });
  return items;
}

export function assess({ executor, reactive, execution, now }: HealthInput): Health {
  const items = [...funding("reactive", "Reactive contract", reactive, MIN_REACTIVE, "REACT"), ...funding("executor", "Executor", executor, MIN_EXECUTOR, "ETH")];

  if (!execution) {
    items.push({ key: "execution", label: "Recent callbacks", value: "Couldn't be read", state: "unknown", note: "The indexer didn't answer." });
  } else {
    const stale = execution.indexedThrough === null || now - execution.indexedThrough > STALE_SEC;
    const s = (state: ItemState): ItemState => (stale ? "unknown" : state);
    items.push({
      key: "indexed",
      label: "Indexer data",
      value: execution.indexedThrough === null ? "No data" : `As of ${ago(now - execution.indexedThrough)}`,
      state: stale ? "unknown" : "ok",
      note: stale ? "Stale: the figures below may be out of date." : undefined,
    });
    const last = Math.max(execution.lastTradeAt ?? 0, execution.lastSweepAt ?? 0) || null;
    items.push({
      key: "last-callback",
      label: "Last successful callback",
      value: last ? ago(now - last) : "None yet",
      state: s(last && now - last > QUIET_SEC ? "warn" : "ok"),
      note: last && now - last > QUIET_SEC ? "No copy and no stop-loss sweep in 12 hours: the cron sweep may have stopped." : undefined,
    });
    const stuck = execution.pendingBatches.filter((b) => now - b.since > PENDING_SEC);
    items.push({
      key: "pending",
      label: "Pending batches",
      value: execution.pendingBatches.length === 0 ? "None" : `${execution.pendingBatches.length} (${stuck.length} waiting over 10 min)`,
      state: s(stuck.length > 0 ? "warn" : "ok"),
      note: stuck.length > 0 ? "Followers past the first batches of a trade haven't been reached yet." : undefined,
    });
    items.push({
      key: "failed",
      label: "Failed copies, last 24 h",
      value: String(execution.failedCopies24h),
      state: s(execution.failedCopies24h > 0 ? "warn" : "ok"),
      note: execution.failedCopies24h > 0 ? "A vault call reverted or ran out of gas; see Activity." : undefined,
    });
  }

  const has = (st: ItemState) => items.some((i) => i.state === st);
  const copyingStopped = items.some((i) => i.state === "bad");
  const unverified = has("unknown");
  const delayed = items.some((i) => (i.key === "pending" || i.key === "last-callback") && i.state === "warn");
  const status = copyingStopped ? "down" : unverified ? "unknown" : has("warn") ? "degraded" : "healthy";
  return { status, copyingStopped, unverified, delayed, items };
}
