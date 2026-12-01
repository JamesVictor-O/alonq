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
 * A vault's copy log: a copy (with the guard mode and latency), a skip with its reason (and, for the price
 * guard, how far off the pool was), a failed vault call, the stop-loss firing, or the vault closing. Sales with
 * trade ID 0 (the stop-loss or close selling everything) are folded into their stop/closed row; one that couldn't
 * run (a Skipped event with trade ID 0: stop-loss, sweep retry or close) is an `unsold` row with its reason, and
 * a token a close couldn't send (WithdrawFailed) is a `kept` row. An `unsold` row is one episode (lib/unsold.ts):
 * repeat tries with the same reason update `attempts` and the last try; every try is kept in vault_sale_attempt.
 */
export const vaultActivity = onchainTable(
  "vault_activity",
  (t) => ({
    id: t.text().primaryKey(), // `${tx}-${logIndex}`
    vault: t.hex().notNull(),
    kind: t.text().notNull(), // copied | skipped | failed | stop | closed | unsold | kept
    tradeId: t.bigint(),
    leader: t.hex(),
    isBuy: t.boolean(),
    token: t.hex(),
    usdg: t.bigint(),
    tokens: t.bigint(),
    feedPrice: t.bigint(),
    guardMode: t.integer(), // 0 live, 1 held
    guardBps: t.integer(),
    deviationBps: t.integer(),
    latencyBlocks: t.integer(),
    reason: t.integer(),
    floor: t.bigint(),
    fee: t.bigint(),
    originTx: t.hex(),
    // `unsold` episodes only:
    attempts: t.integer(), // tries so far
    lastAttemptAt: t.integer(),
    lastAttemptTx: t.hex(),
    resolution: t.text(), // null while open | sold | withdrawn | reason_changed
    resolvedAt: t.integer(),
    resolvedTx: t.hex(),
    time: t.integer().notNull(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
  }),
  (t) => ({ vaultIdx: index().on(t.vault), tradeIdx: index().on(t.tradeId), txIdx: index().on(t.tx) }),
);

/** Every vault sale that couldn't run (Skipped with trade ID 0), one row per try: the full record behind `unsold` rows. */
export const vaultSaleAttempt = onchainTable(
  "vault_sale_attempt",
  (t) => ({
    id: t.text().primaryKey(), // `${tx}-${logIndex}`
    vault: t.hex().notNull(),
    token: t.hex().notNull(),
    reason: t.integer().notNull(),
    time: t.integer().notNull(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
  }),
  (t) => ({ vaultTokenIdx: index().on(t.vault, t.token) }),
);

/**
 * Per vault/token (lib/unsold.ts saleKey): the open `unsold` episode, if any (activityId and reason null when none),
 * and the last event applied, so a replayed or older event is ignored (lib/unsold.ts isAfter).
 */
export const saleState = onchainTable("sale_state", (t) => ({
  id: t.text().primaryKey(),
  activityId: t.text(),
  reason: t.integer(),
  lastBlock: t.bigint().notNull(),
  lastLogIndex: t.integer().notNull(),
}));

/** A leader's Stock Token moved by plain transfer (AlonqReactive.TransferIgnored, on Reactive Network). */
export const leaderTransfer = onchainTable(
  "leader_transfer",
  (t) => ({
    id: t.text().primaryKey(),
    leader: t.hex().notNull(),
    token: t.hex().notNull(),
    counterparty: t.hex().notNull(),
    amount: t.bigint().notNull(),
    received: t.boolean().notNull(),
    originTx: t.hex().notNull(),
    time: t.integer().notNull(),
  }),
  (t) => ({ leaderIdx: index().on(t.leader) }),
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

/**
 * The executor's callbacks, for the automation health view: when a copy callback or a stop-loss sweep last ran on
 * the destination chain, and how many duplicate deliveries it ignored. One row (id "executor").
 */
export const executorHealth = onchainTable("executor_health", (t) => ({
  id: t.text().primaryKey(),
  lastTradeAt: t.integer(),
  lastSweepAt: t.integer(),
  duplicates: t.integer().notNull(),
}));

/** A trade's next batch that the executor asked for (BatchPending) and that hasn't run yet: removed when it does. */
export const pendingBatch = onchainTable("pending_batch", (t) => ({
  id: t.text().primaryKey(), // `${tradeId}-${cursor}`
  tradeId: t.bigint().notNull(),
  cursor: t.bigint().notNull(),
  time: t.integer().notNull(),
}));

