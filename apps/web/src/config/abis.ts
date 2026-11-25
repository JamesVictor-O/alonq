/** Minimal ABIs for the app, hand-kept in step with contracts/src. */

const rulesTuple = {
  type: "tuple",
  name: "rules",
  components: [
    { name: "copyBps", type: "uint16" },
    { name: "maxPerTrade", type: "uint128" },
    { name: "bandBps", type: "uint16" },
    { name: "maxTokenBps", type: "uint16" },
    { name: "stopFloor", type: "uint128" },
    { name: "closedMode", type: "uint8" },
    { name: "closedBandBps", type: "uint16" },
  ],
} as const;


/** Custom errors the vault, factory and executor can revert with (and OpenZeppelin's ERC-20 ones), so
 * viem can name them and the app can explain them. */
const errors = [
  { type: "error", name: "InvalidRules", inputs: [] },
  { type: "error", name: "NotOwner", inputs: [] },
  { type: "error", name: "NotExecutor", inputs: [] },
  { type: "error", name: "NotFactory", inputs: [] },
  { type: "error", name: "AlreadyInitialized", inputs: [] },
  { type: "error", name: "LeaderNotListed", inputs: [] },
  { type: "error", name: "AlreadyFollowing", inputs: [] },
  { type: "error", name: "NotFollowing", inputs: [] },
  { type: "error", name: "OnlyFactory", inputs: [] },
  { type: "error", name: "OnlyVault", inputs: [] },
  {
    type: "error",
    name: "ERC20InsufficientBalance",
    inputs: [{ name: "sender", type: "address" }, { name: "balance", type: "uint256" }, { name: "needed", type: "uint256" }],
  },
  {
    type: "error",
    name: "ERC20InsufficientAllowance",
    inputs: [{ name: "spender", type: "address" }, { name: "allowance", type: "uint256" }, { name: "needed", type: "uint256" }],
  },
  { type: "error", name: "SafeERC20FailedOperation", inputs: [{ name: "token", type: "address" }] },
] as const;

export const factoryAbi = [
  ...errors,
  { type: "function", name: "IMPLEMENTATION", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  {
    type: "function",
    name: "createVault",
    stateMutability: "nonpayable",
    inputs: [{ name: "leader", type: "address" }, rulesTuple, { name: "deposit", type: "uint256" }],
    outputs: [{ name: "vault", type: "address" }],
  },
  {
    type: "function",
    name: "createVaultWithPermit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "leader", type: "address" },
      rulesTuple,
      { name: "deposit", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "v", type: "uint8" },
      { name: "r", type: "bytes32" },
      { name: "s", type: "bytes32" },
    ],
    outputs: [{ name: "vault", type: "address" }],
  },
  {
    type: "function",
    name: "vaultsOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "address[]" }],
  },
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

export const leaderRegistryAbi = [
  {
    type: "function",
    name: "leaders",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "name", type: "string" },
      { name: "handle", type: "string" },
      { name: "feeBps", type: "uint16" },
      { name: "listed", type: "bool" },
    ],
  },
] as const;

export const usdgAbi = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [{ name: "s", type: "address" }, { name: "v", type: "uint256" }],
    outputs: [{ type: "bool" }],
  },
  { type: "function", name: "nonces", stateMutability: "view", inputs: [{ name: "o", type: "address" }], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "eip712Domain",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "fields", type: "bytes1" },
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
      { name: "salt", type: "bytes32" },
      { name: "extensions", type: "uint256[]" },
    ],
  },
  /** Dev mock only: anyone can mint. */
  { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "a", type: "uint256" }], outputs: [] },
] as const;

export const vaultAbi = [
  ...errors,
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "MIN_TRADE", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "deposit", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "setRules", stateMutability: "nonpayable", inputs: [rulesTuple], outputs: [] },
  { type: "function", name: "leader", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "mode", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "stopped", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "netDeposits", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "vaultValue", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "positions", stateMutability: "view", inputs: [], outputs: [{ type: "address[]" }] },
  { type: "function", name: "rules", stateMutability: "view", inputs: [], outputs: [rulesTuple] },
  { type: "function", name: "setMode", stateMutability: "nonpayable", inputs: [{ name: "mode", type: "uint8" }], outputs: [] },
  { type: "function", name: "closeAndWithdraw", stateMutability: "nonpayable", inputs: [], outputs: [] },
] as const;

export const tokenRegistryAbi = [
  {
    type: "function",
    name: "quote",
    stateMutability: "view",
    inputs: [{ name: "token", type: "address" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "price", type: "uint256" },
          { name: "fresh", type: "bool" },
          { name: "active", type: "bool" },
          { name: "decimals", type: "uint8" },
        ],
      },
    ],
  },
] as const;

export const erc20Abi = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
] as const;

export const executorAbi = [
  { type: "function", name: "leaderOf", stateMutability: "view", inputs: [{ name: "vault", type: "address" }], outputs: [{ type: "address" }] },
] as const;
