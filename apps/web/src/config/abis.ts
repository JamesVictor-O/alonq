/** Minimal ABIs for the app, hand-kept in step with contracts/src. */

const rulesTuple = {
  type: "tuple",
  name: "rules",
  components: [
    { name: "copyBps", type: "uint16" },
    { name: "maxPerStockBps", type: "uint16" },
    { name: "weekdayGuardBps", type: "uint16" },
    { name: "offHoursGuardBps", type: "uint16" },
    { name: "followSells", type: "bool" },
    { name: "maxPerTradeUsd", type: "uint128" },
    { name: "stopLossFloorUsd", type: "uint128" },
    { name: "minTradeUsd", type: "uint128" },
    { name: "minLeaderTradeUsd", type: "uint128" },
  ],
} as const;

/** EligibilityRegistry.Attestation, signed with EIP-712 and passed to the factory. */
export const attestationTuple = {
  type: "tuple",
  name: "a",
  components: [
    { name: "wallet", type: "address" },
    { name: "country", type: "bytes2" },
    { name: "notUSPerson", type: "bool" },
    { name: "termsVersion", type: "uint32" },
    { name: "issuedAt", type: "uint64" },
  ],
} as const;


/** Custom errors the vault, factory and executor can revert with (and OpenZeppelin's ERC-20 ones), so
 * viem can name them and the app can explain them. */
const errors = [
  { type: "error", name: "InvalidRules", inputs: [] },
  // EligibilityRegistry.submit, reached through the factory's createVault.
  { type: "error", name: "WrongTerms", inputs: [] },
  { type: "error", name: "Expired", inputs: [] },
  { type: "error", name: "NotEligible", inputs: [] },
  { type: "error", name: "BadSignature", inputs: [] },
  { type: "error", name: "NotOwner", inputs: [] },
  { type: "error", name: "NotExecutor", inputs: [] },
  { type: "error", name: "NotFactory", inputs: [] },
  { type: "error", name: "AlreadyInitialized", inputs: [] },
  { type: "error", name: "LeaderNotListed", inputs: [] },
  { type: "error", name: "AlreadyFollowing", inputs: [] },
  { type: "error", name: "NotFollowing", inputs: [] },
  { type: "error", name: "OnlyFactory", inputs: [] },
  { type: "error", name: "OnlyVault", inputs: [] },
  { type: "error", name: "NotAVault", inputs: [] },
  { type: "error", name: "NotEligible", inputs: [] },
  { type: "error", name: "BadSignature", inputs: [] },
  { type: "error", name: "WrongTerms", inputs: [] },
  { type: "error", name: "Expired", inputs: [] },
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
  { type: "function", name: "ELIGIBILITY", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  {
    type: "function",
    name: "createVault",
    stateMutability: "nonpayable",
    inputs: [{ name: "leader", type: "address" }, rulesTuple, { name: "deposit", type: "uint256" }, { name: "eligibility", type: "bytes" }],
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
      { name: "eligibility", type: "bytes" },
      {
        name: "p",
        type: "tuple",
        components: [
          { name: "deadline", type: "uint256" },
          { name: "v", type: "uint8" },
          { name: "r", type: "bytes32" },
          { name: "s", type: "bytes32" },
        ],
      },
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
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "DOMAIN_SEPARATOR", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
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
          { name: "updatedAt", type: "uint256" },
          { name: "liveStaleness", type: "uint32" },
          { name: "decimals", type: "uint8" },
          { name: "active", type: "bool" },
          { name: "oraclePaused", type: "bool" },
        ],
      },
    ],
  },
] as const;

export const erc20Abi = [
  /** ERC-8056 (Robinhood Stock Tokens): the share amount for display. Raw balances never change on a split. */
  { type: "function", name: "balanceOfUI", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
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
] as const;

/** DEV ONLY: contracts/src/dev/MockVenue.sol, the testnet's fixed-price stand-in for a pool. */
export const mockVenueAbi = [
  { type: "function", name: "price", stateMutability: "view", inputs: [{ name: "token", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "buy", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }, { name: "usdgIn", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "sell", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }, { name: "tokensIn", type: "uint256" }], outputs: [{ type: "uint256" }] },
] as const;

export const executorAbi = [
  { type: "function", name: "DEPLOYER", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "funding", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }, { type: "uint256" }] },
  { type: "function", name: "leaderOf", stateMutability: "view", inputs: [{ name: "vault", type: "address" }], outputs: [{ type: "address" }] },
  { type: "function", name: "followerCount", stateMutability: "view", inputs: [{ name: "leader", type: "address" }], outputs: [{ type: "uint256" }] },
  {
    type: "function",
    name: "followersOf",
    stateMutability: "view",
    inputs: [{ name: "leader", type: "address" }, { name: "from", type: "uint256" }, { name: "to", type: "uint256" }],
    outputs: [{ type: "address[]" }],
  },
] as const;

export const eligibilityAbi = [
  { type: "function", name: "termsVersion", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] },
  { type: "function", name: "isEligible", stateMutability: "view", inputs: [{ name: "wallet", type: "address" }], outputs: [{ type: "bool" }] },
  /** Anyone may submit a signed attestation; the app only simulates it, to check a stored one still verifies. */
  { type: "function", name: "submit", stateMutability: "nonpayable", inputs: [attestationTuple, { name: "signature", type: "bytes" }], outputs: [] },
  { type: "error", name: "WrongTerms", inputs: [] },
  { type: "error", name: "Expired", inputs: [] },
  { type: "error", name: "NotEligible", inputs: [] },
  { type: "error", name: "BadSignature", inputs: [] },
] as const;

export const configAbi = [
  { type: "function", name: "fee", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }, { type: "address" }] },
  { type: "function", name: "maxHeldAge", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] },
] as const;
