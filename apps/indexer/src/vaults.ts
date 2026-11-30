import { ponder, type Context } from "ponder:registry";
import { leaderTrade, leaderTransfer, vault, vaultActivity, vaultToken } from "ponder:schema";
import { and, eq } from "ponder";
import type { Address } from "viem";
import { Erc20MetaAbi } from "../abis/Alonq";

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
  const sale = a.tradeId === 0n;
  await context.db.insert(vaultActivity).values({
    ...where(event),
    kind: sale ? "unsold" : "skipped",
    tradeId: sale ? null : a.tradeId,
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
  await context.db
    .insert(leaderTrade)
    .values({ tradeId: event.args.tradeId, leader: event.args.leader, valueOrFraction: event.args.valueOrFraction, time: Number(event.block.timestamp) })
    .onConflictDoNothing();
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
