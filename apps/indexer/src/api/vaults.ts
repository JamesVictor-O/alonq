import { db } from "ponder:api";
import { leaderTrade, vault, vaultActivity, vaultToken } from "ponder:schema";
import { desc, inArray } from "ponder";
import type { ActivityRow } from "../../../web/src/lib/copy/activity";

const MAX_ROWS = 500;

export type VaultSummary = { address: `0x${string}`; leader: `0x${string}`; createdAt: number; tx: `0x${string}`; copied: number; skipped: number };

/** Summaries and the newest copy-log rows for some vaults (the web app knows a wallet's vaults onchain). */
export async function vaultActivityFor(addresses: `0x${string}`[]): Promise<{ vaults: VaultSummary[]; rows: ActivityRow[] }> {
  if (addresses.length === 0) return { vaults: [], rows: [] };
  const [vaults, events] = await Promise.all([
    db.select().from(vault).where(inArray(vault.address, addresses)),
    db.select().from(vaultActivity).where(inArray(vaultActivity.vault, addresses)).orderBy(desc(vaultActivity.block), desc(vaultActivity.logIndex)),
  ]);
  const tradeIds = [...new Set(events.flatMap((e) => (e.tradeId === null ? [] : [e.tradeId])))];
  const tokens = [...new Set(events.flatMap((e) => (e.token ? [e.token] : [])))];
  const [trades, meta] = await Promise.all([
    tradeIds.length ? db.select().from(leaderTrade).where(inArray(leaderTrade.tradeId, tradeIds)) : [],
    tokens.length ? db.select().from(vaultToken).where(inArray(vaultToken.address, tokens)) : [],
  ]);
  const tradeBy = new Map(trades.map((t) => [t.tradeId, t]));
  const tokenBy = new Map(meta.map((t) => [t.address.toLowerCase(), t]));

  const count = (a: string, kind: string) => events.filter((e) => e.vault.toLowerCase() === a.toLowerCase() && e.kind === kind).length;
  return {
    vaults: vaults.map((v) => ({ address: v.address, leader: v.leader, createdAt: v.createdAt, tx: v.tx, copied: count(v.address, "copied"), skipped: count(v.address, "skipped") })),
    rows: events.slice(0, MAX_ROWS).map((e) => {
      const t = e.tradeId === null ? undefined : tradeBy.get(e.tradeId);
      const m = e.token ? tokenBy.get(e.token.toLowerCase()) : undefined;
      return {
        id: e.id,
        vault: e.vault,
        leader: t?.leader ?? null,
        tradeId: e.tradeId?.toString() ?? null,
        kind: e.kind as ActivityRow["kind"],
        isBuy: e.isBuy,
        token: e.token,
        symbol: m?.symbol ?? null,
        tokenDecimals: m?.decimals ?? null,
        usdg: e.usdg?.toString() ?? null,
        tokens: e.tokens?.toString() ?? null,
        reason: e.reason,
        floor: e.floor?.toString() ?? null,
        leaderValue: t?.valueOrFraction.toString() ?? null,
        time: e.time,
        tx: e.tx,
      };
    }),
  };
}
