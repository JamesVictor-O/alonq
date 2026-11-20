import { ponder } from "ponder:registry";
import { ethPrice, mark, poolCursor, trade, untrackedPool } from "ponder:schema";
import { getAddress, type Hex } from "viem";
import { decimalsOf, ethUsdPoolId, poolsById } from "../lib/markets";
import { ethUsdFromPool, markPrice, poolLiquidityUsd, tokenPriceInQuote, tradeFromSwap } from "../lib/pricing";

const HOUR = 3_600;

ponder.on("StockSwaps:Swap", async ({ event, context }) => {
  const { db } = context;
  const id = event.args.id.toLowerCase();
  const pool = poolsById.get(id);
  if (!pool) return;
  const side = { tokenIs0: pool.tokenIs0, decimals0: decimalsOf(pool.currency0), decimals1: decimalsOf(pool.currency1) };
  const { amount0, amount1, sqrtPriceX96, liquidity } = event.args;

  // ETH/USDG pools only price ETH (the deepest one; the others would just add noise).
  if (pool.symbol === null) {
    if (id === ethUsdPoolId)
      await db.insert(ethPrice).values({ id: "ETH", usd: ethUsdFromPool(sqrtPriceX96), block: event.block.number }).onConflictDoUpdate({ usd: ethUsdFromPool(sqrtPriceX96), block: event.block.number });
    return;
  }

  let quoteUsd = 1;
  if (pool.quote === "ETH") {
    const eth = await db.find(ethPrice, { id: "ETH" });
    if (!eth) return; // no ETH/USD yet (the first minutes of the window): can't value the trade
    quoteUsd = eth.usd;
  }

  const t = tradeFromSwap(amount0, amount1, side);
  const postPrice = markPrice(tokenPriceInQuote(sqrtPriceX96, side) * quoteUsd, liquidity, t ? t.priceInQuote * quoteUsd : null);
  if (postPrice === null) return; // emptied a range without a fill: nothing trustworthy to record
  const time = Number(event.block.timestamp);
  const hour = Math.floor(time / HOUR) * HOUR;
  await db
    .insert(mark)
    .values({ id: `${pool.symbol}-${hour}`, ticker: pool.symbol, hour, price: postPrice })
    .onConflictDoUpdate({ price: postPrice });

  const tradeId = `${event.transaction.hash}-${event.log.logIndex}`;
  if (t) {
    const price = t.priceInQuote * quoteUsd;
    await db.insert(trade).values({
      id: tradeId,
      // The PoolManager's `sender` is the router; the trader is whoever sent the transaction.
      trader: getAddress(event.transaction.from),
      tx: event.transaction.hash,
      logIndex: event.log.logIndex,
      block: event.block.number,
      time,
      pool: id as Hex,
      ticker: pool.symbol,
      side: t.side,
      qty: t.qty,
      price,
      usd: t.qty * price,
      poolLiquidityUsd: poolLiquidityUsd(liquidity, sqrtPriceX96, side, postPrice, quoteUsd),
      midPrice: postPrice,
      nextBlockPrice: postPrice, // provisional until a later swap in this pool settles it
    });
  }

  // Next-block price: trades in the previous block get this block's latest price; trades earlier in this
  // block get it provisionally (it stays if nobody trades this pool in the next block).
  const cursor = await db.find(poolCursor, { pool: id as Hex });
  const settle = async (ids: readonly string[]) => {
    for (const tid of ids) if (tid !== tradeId) await db.update(trade, { id: tid }).set({ nextBlockPrice: postPrice });
  };
  if (!cursor) {
    await db.insert(poolCursor).values({ pool: id as Hex, block: event.block.number, tradeIds: t ? [tradeId] : [] });
  } else if (cursor.block === event.block.number) {
    await settle(cursor.tradeIds);
    await db.update(poolCursor, { pool: id as Hex }).set({ tradeIds: t ? [...cursor.tradeIds, tradeId] : cursor.tradeIds });
  } else {
    if (cursor.block === event.block.number - 1n) await settle(cursor.tradeIds);
    await db.update(poolCursor, { pool: id as Hex }).set({ block: event.block.number, tradeIds: t ? [tradeId] : [] });
  }
});

ponder.on("NewStockPools:Initialize", async ({ event, context }) => {
  const id = event.args.id.toLowerCase() as Hex;
  if (poolsById.has(id)) return;
  await context.db
    .insert(untrackedPool)
    .values({
      id,
      currency0: event.args.currency0,
      currency1: event.args.currency1,
      fee: event.args.fee,
      tickSpacing: event.args.tickSpacing,
      hooks: event.args.hooks,
      block: event.block.number,
    })
    .onConflictDoNothing();
});
