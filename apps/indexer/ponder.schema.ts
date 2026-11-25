import { index, onchainTable } from "ponder";

/** One Stock Token swap by a wallet, in USD. */
export const trade = onchainTable(
  "trade",
  (t) => ({
    id: t.text().primaryKey(), // `${tx}-${logIndex}`
    trader: t.hex().notNull(),
    tx: t.hex().notNull(),
    logIndex: t.integer().notNull(),
    block: t.bigint().notNull(),
    time: t.integer().notNull(),
    pool: t.hex().notNull(),
    ticker: t.text().notNull(),
    side: t.text().notNull(),
    qty: t.doublePrecision().notNull(),
    price: t.doublePrecision().notNull(),
    usd: t.doublePrecision().notNull(),
    poolLiquidityUsd: t.doublePrecision().notNull(),
    /** The pool's mid price right after this swap (no fee or slippage), USD. */
    midPrice: t.doublePrecision().notNull(),
    /** The pool's price after the next block (or after this block if nobody traded in the next one). */
    nextBlockPrice: t.doublePrecision().notNull(),
  }),
  (t) => ({ traderIdx: index().on(t.trader), timeIdx: index().on(t.time), tickerIdx: index().on(t.ticker) }),
);

/** Latest USD price per Stock Token per hour: the price book for marks and charts. */
export const mark = onchainTable(
  "mark",
  (t) => ({
    id: t.text().primaryKey(), // `${ticker}-${hour}`
    ticker: t.text().notNull(),
    hour: t.integer().notNull(),
    price: t.doublePrecision().notNull(),
  }),
  (t) => ({ tickerIdx: index().on(t.ticker) }),
);

/** Running state: ETH/USD and, per pool, the trades of its last two blocks (for next-block prices). */
export const ethPrice = onchainTable("eth_price", (t) => ({
  id: t.text().primaryKey(), // "ETH"
  usd: t.doublePrecision().notNull(),
  block: t.bigint().notNull(),
}));

export const poolCursor = onchainTable("pool_cursor", (t) => ({
  pool: t.hex().primaryKey(),
  block: t.bigint().notNull(),
  tradeIds: t.text().array().notNull(),
}));

/** Pools created for Stock Tokens after the market sync: not indexed until `pnpm sync-markets` adds them. */
export const untrackedPool = onchainTable("untracked_pool", (t) => ({
  id: t.hex().primaryKey(),
  currency0: t.hex().notNull(),
  currency1: t.hex().notNull(),
  fee: t.integer().notNull(),
  tickSpacing: t.integer().notNull(),
  hooks: t.hex().notNull(),
  block: t.bigint().notNull(),
}));

// ------------------------------------------------------------------------------------------- vaults

/** An ALONQ vault, from the factory's VaultCreated. */
export const vault = onchainTable(
  "vault",
  (t) => ({
    address: t.hex().primaryKey(),
    owner: t.hex().notNull(),
    leader: t.hex().notNull(),
    deposit: t.bigint().notNull(),
    createdAt: t.integer().notNull(),
    block: t.bigint().notNull(),
    tx: t.hex().notNull(),
  }),
  (t) => ({ ownerIdx: index().on(t.owner) }),
);

/**
 * A vault's copy log: a copy, a skip with its reason, the stop-loss firing, or the vault closing. Sales
 * with trade ID 0 (the stop-loss or close selling everything) are folded into their stop/closed row.
 */
export const vaultActivity = onchainTable(
  "vault_activity",
  (t) => ({
    id: t.text().primaryKey(), // `${tx}-${logIndex}`
    vault: t.hex().notNull(),
    kind: t.text().notNull(), // copied | skipped | stop | closed
    tradeId: t.bigint(),
    isBuy: t.boolean(),
    token: t.hex(),
    usdg: t.bigint(),
    tokens: t.bigint(),
    reason: t.integer(),
    floor: t.bigint(),
    time: t.integer().notNull(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
  }),
  (t) => ({ vaultIdx: index().on(t.vault), tradeIdx: index().on(t.tradeId) }),
);

/** The leader's side of a copied trade (AlonqExecutor.TradeProcessed, first batch). */
export const leaderTrade = onchainTable("leader_trade", (t) => ({
  tradeId: t.bigint().primaryKey(),
  leader: t.hex().notNull(),
  /** USDG notional for a buy; the fraction sold (1e18 = 100%) for a sell. */
  valueOrFraction: t.bigint().notNull(),
  time: t.integer().notNull(),
}));

/** Symbol and decimals of each token a vault touched. */
export const vaultToken = onchainTable("vault_token", (t) => ({
  address: t.hex().primaryKey(),
  symbol: t.text().notNull(),
  decimals: t.integer().notNull(),
}));
