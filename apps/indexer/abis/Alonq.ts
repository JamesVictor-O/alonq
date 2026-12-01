/** The ALONQ events the indexer reads (contracts/src). Hand-kept in step with the contracts. */

export const VaultFactoryAbi = [
  {
    type: "event",
    name: "VaultCreated",
    inputs: [
      { name: "owner", type: "address", indexed: true },
      { name: "vault", type: "address", indexed: true },
      { name: "leader", type: "address", indexed: true },
      { name: "deposit", type: "uint256", indexed: false },
    ],
  },
] as const;

export const VaultAbi = [
  {
    type: "event",
    name: "Copied",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "leader", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "isBuy", type: "bool", indexed: false },
      { name: "usdgAmount", type: "uint256", indexed: false },
      { name: "tokenAmount", type: "uint256", indexed: false },
      { name: "feedPrice", type: "uint256", indexed: false },
      { name: "guardMode", type: "uint8", indexed: false },
      { name: "latencyBlocks", type: "uint256", indexed: false },
      { name: "originTx", type: "bytes32", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Skipped",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "leader", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "isBuy", type: "bool", indexed: false },
      { name: "reason", type: "uint8", indexed: false },
      { name: "guardMode", type: "uint8", indexed: false },
      { name: "guardBps", type: "uint256", indexed: false },
      { name: "deviationBps", type: "uint256", indexed: false },
      { name: "originTx", type: "bytes32", indexed: false },
    ],
  },
  {
    type: "event",
    name: "StopLossTriggered",
    inputs: [
      { name: "value", type: "uint256", indexed: false },
      { name: "floor", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "FeeCharged",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "recipient", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  { type: "event", name: "Closed", inputs: [{ name: "usdgOut", type: "uint256", indexed: false }] },
  {
    type: "event",
    name: "SellCaughtUp",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "tokenAmount", type: "uint256", indexed: false },
      { name: "usdgAmount", type: "uint256", indexed: false },
      { name: "feedPrice", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Withdrawn",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "WithdrawFailed",
    inputs: [
      { name: "token", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
] as const;

export const ExecutorAbi = [
  {
    type: "event",
    name: "TradeProcessed",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "leader", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "isBuy", type: "bool", indexed: false },
      { name: "amount", type: "uint256", indexed: false },
      { name: "valueOrFraction", type: "uint256", indexed: false },
      { name: "originTx", type: "bytes32", indexed: false },
      { name: "cursor", type: "uint256", indexed: false },
      { name: "processed", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "CopyFailed",
    inputs: [
      { name: "vault", type: "address", indexed: true },
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "leader", type: "address", indexed: true },
      { name: "token", type: "address", indexed: false },
      { name: "isBuy", type: "bool", indexed: false },
      { name: "reason", type: "uint8", indexed: false },
      { name: "originTx", type: "bytes32", indexed: false },
      { name: "revertData", type: "bytes", indexed: false },
    ],
  },
  {
    type: "event",
    name: "BatchPending",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "leader", type: "address", indexed: true },
      { name: "nextCursor", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "SweepProcessed",
    inputs: [
      { name: "cursor", type: "uint256", indexed: false },
      { name: "checked", type: "uint256", indexed: false },
      { name: "stopped", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "CopyAlreadyProcessed",
    inputs: [
      { name: "vault", type: "address", indexed: true },
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "tradeKey", type: "bytes32", indexed: true },
    ],
  },
] as const;

/** AlonqReactive, on Reactive Network: a leader's Stock Token moved without a venue on the other side. */
export const ReactiveAbi = [
  {
    type: "event",
    name: "TransferIgnored",
    inputs: [
      { name: "leader", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "counterparty", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "received", type: "bool", indexed: false },
      { name: "originTx", type: "bytes32", indexed: false },
    ],
  },
] as const;

export const Erc20MetaAbi = [
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
] as const;
