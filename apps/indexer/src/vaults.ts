import { ponder, type Context } from "ponder:registry";
import { leaderTrade, vault, vaultActivity, vaultToken } from "ponder:schema";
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

ponder.on("Vault:CopyExecuted", async ({ event, context }) => {
  if (event.args.tradeId === 0n) return; // a stop-loss or close sale: shown as its stop/closed row
  await token(context, event.args.token);
  await context.db.insert(vaultActivity).values({
    ...where(event),
    kind: "copied",
    tradeId: event.args.tradeId,
    isBuy: event.args.isBuy,
    token: event.args.token,
    usdg: event.args.usdgAmount,
    tokens: event.args.tokenAmount,
  });
});

ponder.on("Vault:CopySkipped", async ({ event, context }) => {
  await token(context, event.args.token);
  await context.db.insert(vaultActivity).values({
    ...where(event),
    kind: "skipped",
    tradeId: event.args.tradeId,
    isBuy: event.args.isBuy,
    token: event.args.token,
    reason: event.args.reason,
  });
});

ponder.on("Vault:StopTriggered", async ({ event, context }) => {
  await context.db.insert(vaultActivity).values({ ...where(event), kind: "stop", usdg: event.args.value, floor: event.args.floor });
});

ponder.on("Vault:Closed", async ({ event, context }) => {
  await context.db.insert(vaultActivity).values({ ...where(event), kind: "closed", usdg: event.args.usdgOut });
});

ponder.on("Executor:TradeProcessed", async ({ event, context }) => {
  // One event per batch of followers; the first carries the same trade.
  await context.db
    .insert(leaderTrade)
    .values({ tradeId: event.args.tradeId, leader: event.args.leader, valueOrFraction: event.args.valueOrFraction, time: Number(event.block.timestamp) })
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
