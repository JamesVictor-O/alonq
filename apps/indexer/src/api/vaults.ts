import { db } from "ponder:api";
import { executorHealth, leaderTrade, leaderTransfer, pendingBatch, vault, vaultActivity, vaultToken } from "ponder:schema";
import { and, desc, eq, gte, inArray } from "ponder";
import { trade } from "ponder:schema";
import { vaults as vaultsCfg } from "../../lib/vaults";
import { markets } from "../../lib/markets";
import type { ActivityRow } from "../../../web/src/lib/copy/activity";

const MAX_ROWS = 500;
type Hex = `0x${string}`;

export type VaultSummary = { address: Hex; leader: Hex; createdAt: number; tx: Hex; copied: number; skipped: number };

/**
 * Summaries and the newest activity for some vaults (the web app knows a wallet's vaults onchain): each
 * vault's copies and skips, plus its leader's plain transfers since the vault was created.
 */
export async function vaultActivityFor(addresses: Hex[]): Promise<{ vaults: VaultSummary[]; rows: ActivityRow[] }> {
  if (addresses.length === 0) return { vaults: [], rows: [] };
  const [vaults, events] = await Promise.all([
    db.select().from(vault).where(inArray(vault.address, addresses)),
    db.select().from(vaultActivity).where(inArray(vaultActivity.vault, addresses)).orderBy(desc(vaultActivity.block), desc(vaultActivity.logIndex)),
  ]);
  const leaders = [...new Set(vaults.map((v) => v.leader))];
  const transfers = leaders.length ? await db.select().from(leaderTransfer).where(inArray(leaderTransfer.leader, leaders)) : [];

  const tradeIds = [...new Set(events.flatMap((e) => (e.tradeId === null ? [] : [e.tradeId])))];
  const tokens = [...new Set([...events.flatMap((e) => (e.token ? [e.token] : [])), ...transfers.map((t) => t.token)])];
  const [trades, meta] = await Promise.all([
    tradeIds.length ? db.select().from(leaderTrade).where(inArray(leaderTrade.tradeId, tradeIds)) : [],
    tokens.length ? db.select().from(vaultToken).where(inArray(vaultToken.address, tokens)) : [],
  ]);
  const tradeBy = new Map(trades.map((t) => [t.tradeId, t]));
  const tokenBy = new Map(meta.map((t) => [t.address.toLowerCase(), t]));
  const count = (a: string, kind: string) => events.filter((e) => e.vault.toLowerCase() === a.toLowerCase() && e.kind === kind).length;

  const rows: ActivityRow[] = events.map((e) => {
    const t = e.tradeId === null ? undefined : tradeBy.get(e.tradeId);
    const m = e.token ? tokenBy.get(e.token.toLowerCase()) : undefined;
    return {
      id: e.id,
      vault: e.vault,
      kind: e.kind as ActivityRow["kind"],
      tradeId: e.tradeId?.toString() ?? null,
      leader: e.leader ?? t?.leader ?? null,
      isBuy: e.isBuy,
      token: e.token,
      symbol: m?.symbol ?? null,
      tokenDecimals: m?.decimals ?? null,
      usdg: e.usdg?.toString() ?? null,
      tokens: e.tokens?.toString() ?? null,
      feedPrice: e.feedPrice?.toString() ?? null,
      guardMode: e.guardMode === null ? null : e.guardMode === 1 ? "held" : "live",
      guardBps: e.guardBps,
      deviationBps: e.deviationBps,
      latencyBlocks: e.latencyBlocks,
      reason: e.reason,
      floor: e.floor?.toString() ?? null,
      fee: e.fee?.toString() ?? null,
      leaderValue: t?.valueOrFraction.toString() ?? null,
      counterparty: null,
      received: null,
      originTx: e.originTx,
      tx: e.tx,
      time: e.time,
      attempts: e.attempts,
      lastAttemptAt: e.lastAttemptAt,
      resolution: e.resolution as ActivityRow["resolution"],
      resolvedAt: e.resolvedAt,
    };
  });

  // A leader's transfer shows on every vault that followed them when it happened.
  for (const tr of transfers) {
    for (const v of vaults) {
      if (v.leader.toLowerCase() !== tr.leader.toLowerCase() || tr.time < v.createdAt) continue;
      const m = tokenBy.get(tr.token.toLowerCase());
      rows.push({
        id: `${tr.id}-${v.address}`,
        vault: v.address,
        kind: "transfer",
        tradeId: null,
        leader: tr.leader,
        isBuy: null,
        token: tr.token,
        symbol: m?.symbol ?? null,
        tokenDecimals: m?.decimals ?? null,
        usdg: null,
        tokens: tr.amount.toString(),
        feedPrice: null,
        guardMode: null,
        guardBps: null,
        deviationBps: null,
        latencyBlocks: null,
        reason: null,
        floor: null,
        fee: null,
        leaderValue: null,
        counterparty: tr.counterparty,
        received: tr.received,
        originTx: tr.originTx,
        tx: null,
        time: tr.time,
      });
    }
  }
  rows.sort((a, b) => b.time - a.time);

  return {
    vaults: vaults.map((v) => ({ address: v.address, leader: v.leader, createdAt: v.createdAt, tx: v.tx, copied: count(v.address, "copied"), skipped: count(v.address, "skipped") + count(v.address, "failed") })),
    rows: rows.slice(0, MAX_ROWS),
  };
}

/** Seconds per block on the vaults' chain: Base Sepolia's 2 s in dev, Robinhood Chain's from the market sync. */
const blockTimeSec = () => (vaultsCfg.chain === "baseSepolia" ? 2 : markets.blockTimeSec);

/**
 * The median time from a leader's trade to the copy over the last `days` days: Copied events' latencyBlocks
 * times the block time. Null without data, so the app makes no claim.
 */
export async function copyLatency(days = 7): Promise<{ medianSeconds: number | null; copies: number }> {
  const since = Math.floor(Date.now() / 1000) - days * 86_400;
  const rows = await db
    .select({ blocks: vaultActivity.latencyBlocks })
    .from(vaultActivity)
    .where(and(eq(vaultActivity.kind, "copied"), gte(vaultActivity.time, since)));
  const v = rows.flatMap((r) => (r.blocks === null ? [] : [r.blocks])).sort((a, b) => a - b);
  if (v.length === 0) return { medianSeconds: null, copies: 0 };
  const mid = v.length >> 1;
  const blocks = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  return { medianSeconds: Math.max(1, Math.round(blocks * blockTimeSec())), copies: v.length };
}

/** When a leader last traded a Stock Token: copied trades (any chain) or Robinhood Chain swaps, whichever is later. */
export async function lastLeaderTrade(leader: Hex): Promise<number | null> {
  const [copied, swapped] = await Promise.all([
    db.select({ t: leaderTrade.time }).from(leaderTrade).where(eq(leaderTrade.leader, leader)).orderBy(desc(leaderTrade.time)).limit(1),
    db.select({ t: trade.time }).from(trade).where(eq(trade.trader, leader)).orderBy(desc(trade.time)).limit(1),
  ]);
  const t = Math.max(copied[0]?.t ?? 0, swapped[0]?.t ?? 0);
  return t > 0 ? t : null;
}

/** The executor's recent callbacks, from its events: what the automation health view needs from the indexer. */
export type ExecutionHealth = {
  lastTradeAt: number | null;
  lastSweepAt: number | null;
  duplicates: number;
  failedCopies24h: number;
  /** Batches the executor asked for that haven't run, oldest first. */
  pendingBatches: { tradeId: string; cursor: string; since: number }[];
};

export async function executionHealth(): Promise<ExecutionHealth> {
  const since = Math.floor(Date.now() / 1000) - 86_400;
  const [h] = await db.select().from(executorHealth).where(eq(executorHealth.id, "executor"));
  const failed = await db
    .select({ id: vaultActivity.id })
    .from(vaultActivity)
    .where(and(eq(vaultActivity.kind, "failed"), gte(vaultActivity.time, since)));
  const pending = await db.select().from(pendingBatch).orderBy(pendingBatch.time).limit(20);
  return {
    lastTradeAt: h?.lastTradeAt ?? null,
    lastSweepAt: h?.lastSweepAt ?? null,
    duplicates: h?.duplicates ?? 0,
    failedCopies24h: failed.length,
    pendingBatches: pending.map((p) => ({ tradeId: p.tradeId.toString(), cursor: p.cursor.toString(), since: p.time })),
  };
}

