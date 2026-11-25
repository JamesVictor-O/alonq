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
    name: "CopyExecuted",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "isBuy", type: "bool", indexed: false },
      { name: "usdgAmount", type: "uint256", indexed: false },
      { name: "tokenAmount", type: "uint256", indexed: false },
      { name: "price", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "CopySkipped",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "isBuy", type: "bool", indexed: false },
      { name: "reason", type: "uint8", indexed: false },
    ],
  },
  {
    type: "event",
    name: "StopTriggered",
    inputs: [
      { name: "value", type: "uint256", indexed: false },
      { name: "floor", type: "uint256", indexed: false },
    ],
  },
  { type: "event", name: "Closed", inputs: [{ name: "usdgOut", type: "uint256", indexed: false }] },
] as const;

export const ExecutorAbi = [
  {
    type: "event",
    name: "TradeProcessed",
    inputs: [
      { name: "tradeId", type: "uint256", indexed: true },
      { name: "leader", type: "address", indexed: true },
      { name: "cursor", type: "uint256", indexed: false },
      { name: "processed", type: "uint256", indexed: false },
      { name: "valueOrFraction", type: "uint256", indexed: false },
    ],
  },
] as const;

export const Erc20MetaAbi = [
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;
