import type { Address } from "viem";

/** Robinhood Chain mainnet. */
export const CHAIN_ID = 4663;

/** Uniswap v4 PoolManager (fork-tested in contracts/test/fork). */
export const POOL_MANAGER: Address = "0x8366a39cc670b4001a1121b8f6a443a643e40951";

/** The PoolManager's first event (OwnershipTransferred at deployment), found by bisecting eth_getLogs. */
export const POOL_MANAGER_START_BLOCK = 9_070;

/** USDG, 6 decimals (fork-tested). Priced at $1. */
export const USDG: Address = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";

/** Native ETH is currency 0x0 in Uniswap v4. */
export const ETH: Address = "0x0000000000000000000000000000000000000000";

/** The official Stock Token list (Robinhood's public API, documented at docs.robinhood.com/chain/stock-token-apis). */
export const ASSETS_API = "https://api.robinhood.com/rhj/assets";

/** A dedicated RPC is strongly recommended: the public endpoint rate-limits long backfills. */
export const RPC_URL = process.env.PONDER_RPC_URL_4663 ?? process.env.ROBINHOOD_RPC ?? "https://rpc.mainnet.chain.robinhood.com";
