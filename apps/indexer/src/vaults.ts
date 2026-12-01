import { ponder, type Context } from "ponder:registry";
import { executorHealth, leaderTrade, leaderTransfer, pendingBatch, saleState, vault, vaultActivity, vaultSaleAttempt, vaultToken } from "ponder:schema";
import { and, eq } from "ponder";
import type { Address } from "viem";
import { Erc20MetaAbi } from "../abis/Alonq";
import { saleKey, step, type Resolution, type SaleState } from "../lib/unsold";

ponder.on("VaultFactory:VaultCreated", async ({ event, context }) => {
  await context.db.insert(vault).values({
    address: event.args.vault,
    owner: event.args.owner,
    leader: event.args.leader,
    deposit: event.args.deposit,
    createdAt: Number(event.block.timestamp),
    block: event.block.number,
    tx: event.transaction.hash,
  });
});

ponder.on("Vault:Copied", async ({ event, context }) => {
  if (!event.args.isBuy) await resolveSale(context, event.log.address, event.args.token, "sold", event);
  if (event.args.tradeId === 0n) return; // a stop-loss or close sale: shown as its stop/closed row
  const a = event.args;
  await token(context, a.token);
  await context.db.insert(vaultActivity).values({
    ...where(event),
    kind: "copied",
    tradeId: a.tradeId,
    leader: a.leader,
    isBuy: a.isBuy,
    token: a.token,
    usdg: a.usdgAmount,
    tokens: a.tokenAmount,
    feedPrice: a.feedPrice,
    guardMode: a.guardMode,
    latencyBlocks: Number(a.latencyBlocks),
    originTx: a.originTx,
  });
});

ponder.on("Vault:Skipped", async ({ event, context }) => {
  const a = event.args;
  await token(context, a.token);
  // Trade 0: no leader trade behind it. A vault sale (stop-loss, sweep retry, close) that couldn't run, not a copy.
  if (a.tradeId === 0n) return blockedSale(context, event);
  await context.db.insert(vaultActivity).values({
    ...where(event),
    kind: "skipped",
    tradeId: a.tradeId,
    leader: a.leader,
    isBuy: a.isBuy,
    token: a.token,
    reason: a.reason,
    guardMode: a.guardMode,
    guardBps: Number(a.guardBps),
    deviationBps: Number(a.deviationBps),
    originTx: a.originTx,
  });
});

// The fee follows its copy in the same transaction: attach it to that row.
ponder.on("Vault:FeeCharged", async ({ event, context }) => {
  await context.db.sql
    .update(vaultActivity)
    .set({ fee: event.args.amount })
    .where(and(eq(vaultActivity.tx, event.transaction.hash), eq(vaultActivity.vault, event.log.address), eq(vaultActivity.kind, "copied")));
});

ponder.on("Vault:StopLossTriggered", async ({ event, context }) => {
  await context.db.insert(vaultActivity).values({ ...where(event), kind: "stop", usdg: event.args.value, floor: event.args.floor });
});

// ------------------------------------------------------------------ vault sales that couldn't run

type SkippedEvent = Located & { args: { leader: Address; token: Address; reason: number; guardMode: number; guardBps: bigint; deviationBps: bigint } };

/** Every try is stored; the activity list gets one row per episode (the rule is lib/unsold.ts step). */
async function blockedSale(context: Context, event: SkippedEvent) {
  const a = event.args;
  const at = where(event);
  const key = saleKey(at.vault, a.token);
  if (!(await context.db.find(vaultSaleAttempt, { id: at.id }))) {
    await context.db.insert(vaultSaleAttempt).values({ ...at, token: a.token, reason: a.reason });
  }
  const { effect, next } = step(await loadState(context, key), { kind: "blocked", id: at.id, reason: a.reason, at });
  if (effect.kind === "extend") {
    const row = await context.db.find(vaultActivity, { id: effect.activityId });
    await context.db.update(vaultActivity, { id: effect.activityId }).set({ attempts: (row?.attempts ?? 1) + 1, lastAttemptAt: at.time, lastAttemptTx: at.tx });
  } else if (effect.kind === "open") {
    if (effect.close) await resolveRow(context, effect.close, "reason_changed", at);
    await context.db.insert(vaultActivity).values({
      ...at,
      kind: "unsold",
      leader: a.leader,
      isBuy: false,
      token: a.token,
      reason: a.reason,
      guardMode: a.guardMode,
      guardBps: Number(a.guardBps),
      deviationBps: Number(a.deviationBps),
      attempts: 1,
      lastAttemptAt: at.time,
      lastAttemptTx: at.tx,
    });
  }
  if (effect.kind !== "ignore") await saveState(context, key, next);
}

/** The pair's sale or withdrawal: close its open episode, keeping the row. */
async function resolveSale(context: Context, vaultAddress: Address, tokenAddress: Address, how: Resolution, event: Located) {
  const key = saleKey(vaultAddress, tokenAddress);
  const at = where(event);
  const { effect, next } = step(await loadState(context, key), { kind: "resolved", how, at });
  if (effect.kind !== "resolve") return;
  if (effect.activityId) await resolveRow(context, effect.activityId, how, at);
  await saveState(context, key, next);
}

async function loadState(context: Context, key: string): Promise<SaleState> {
  const s = await context.db.find(saleState, { id: key });
  return s ? { activityId: s.activityId, reason: s.reason, last: { block: s.lastBlock, logIndex: s.lastLogIndex } } : null;
}

async function saveState(context: Context, key: string, s: SaleState) {
  if (!s) return;
  const values = { activityId: s.activityId, reason: s.reason, lastBlock: s.last.block, lastLogIndex: s.last.logIndex };
  await context.db.insert(saleState).values({ id: key, ...values }).onConflictDoUpdate(values);
}

async function resolveRow(context: Context, activityId: string, how: Resolution, at: { time: number; tx: Address }) {
  const row = await context.db.find(vaultActivity, { id: activityId });
  if (!row || row.resolution) return; // resolved once, never rewritten
  await context.db.update(vaultActivity, { id: activityId }).set({ resolution: how, resolvedAt: at.time, resolvedTx: at.tx });
}

ponder.on("Vault:SellCaughtUp", async ({ event, context }) => {
  await resolveSale(context, event.log.address, event.args.token, "sold", event);
});

// The owner took the tokens (a withdrawal, or a close handing over what it couldn't sell): resolved once none are left.
ponder.on("Vault:Withdrawn", async ({ event, context }) => {
  const left = await context.client
    .readContract({ address: event.args.token, abi: Erc20MetaAbi, functionName: "balanceOf", args: [event.log.address] })
    .catch(() => null);
  if (left === 0n) await resolveSale(context, event.log.address, event.args.token, "withdrawn", event);
});

ponder.on("Vault:WithdrawFailed", async ({ event, context }) => {
  await token(context, event.args.token);
  await context.db.insert(vaultActivity).values({ ...where(event), kind: "kept", token: event.args.token, tokens: event.args.amount });
});

ponder.on("Vault:Closed", async ({ event, context }) => {
  await context.db.insert(vaultActivity).values({ ...where(event), kind: "closed", usdg: event.args.usdgOut });
});

ponder.on("Executor:CopyFailed", async ({ event, context }) => {
  const a = event.args;
  await context.db.insert(vaultActivity).values({
    ...where(event),
    vault: a.vault,
    kind: "failed",
    tradeId: a.tradeId,
    leader: a.leader,
    isBuy: a.isBuy,
    token: a.token,
    reason: a.reason,
    originTx: a.originTx,
  });
});

ponder.on("Executor:TradeProcessed", async ({ event, context }) => {
  // One event per batch of followers; the first carries the same trade.
  const time = Number(event.block.timestamp);
  await context.db
    .insert(leaderTrade)
    .values({ tradeId: event.args.tradeId, leader: event.args.leader, valueOrFraction: event.args.valueOrFraction, time })
    .onConflictDoNothing();
  await context.db.insert(executorHealth).values({ id: "executor", lastTradeAt: time, duplicates: 0 }).onConflictDoUpdate({ lastTradeAt: time });
  await context.db.delete(pendingBatch, { id: `${event.args.tradeId}-${event.args.cursor}` }); // that batch has run
});

// The executor asked for a trade's next batch: pending until a TradeProcessed with that cursor arrives.
ponder.on("Executor:BatchPending", async ({ event, context }) => {
  const a = event.args;
  await context.db
    .insert(pendingBatch)
    .values({ id: `${a.tradeId}-${a.nextCursor}`, tradeId: a.tradeId, cursor: a.nextCursor, time: Number(event.block.timestamp) })
    .onConflictDoNothing();
});

ponder.on("Executor:SweepProcessed", async ({ event, context }) => {
  const time = Number(event.block.timestamp);
  await context.db.insert(executorHealth).values({ id: "executor", lastSweepAt: time, duplicates: 0 }).onConflictDoUpdate({ lastSweepAt: time });
});

ponder.on("Executor:CopyAlreadyProcessed", async ({ context }) => {
  await context.db
    .insert(executorHealth)
    .values({ id: "executor", duplicates: 1 })
    .onConflictDoUpdate((row) => ({ duplicates: row.duplicates + 1 }));
});

ponder.on("Reactive:TransferIgnored", async ({ event, context }) => {
  const a = event.args;
  await context.db
    .insert(leaderTransfer)
    .values({
      id: `${event.transaction.hash}-${event.log.logIndex}`,
      leader: a.leader,
      token: a.token,
      counterparty: a.counterparty,
      amount: a.amount,
      received: a.received,
      originTx: a.originTx,
      time: Number(event.block.timestamp),
    })
    .onConflictDoNothing();
});

type Located = { log: { address: Address; logIndex: number }; block: { number: bigint; timestamp: bigint }; transaction: { hash: `0x${string}` } };

function where(event: Located) {
  return {
    id: `${event.transaction.hash}-${event.log.logIndex}`,
    vault: event.log.address,
    time: Number(event.block.timestamp),
    block: event.block.number,
    logIndex: event.log.logIndex,
    tx: event.transaction.hash,
  };
}

/** Records a token's symbol and decimals the first time a vault touches it. */
async function token(context: Context, address: Address) {
  if (await context.db.find(vaultToken, { address })) return;
  const [symbol, decimals] = await Promise.all([
    context.client.readContract({ address, abi: Erc20MetaAbi, functionName: "symbol" }).catch(() => "?"),
    context.client.readContract({ address, abi: Erc20MetaAbi, functionName: "decimals" }).catch(() => 18),
  ]);
  await context.db.insert(vaultToken).values({ address, symbol, decimals: Number(decimals) }).onConflictDoNothing();
}
