import { createConfig } from "ponder";
import { PoolManagerAbi } from "./abis/PoolManager";
import { CHAIN_ID, POOL_MANAGER, POOL_MANAGER_START_BLOCK, RPC_URL } from "./lib/chain";
import { markets, stockPoolIds, tokenAddresses } from "./lib/markets";

/**
 * History window. A full backfill is ~6M swaps; every block with a swap is fetched to learn who traded, which
 * takes days on the public RPC. SWAPS_FROM_DAYS (default 30) starts that many days before the market sync;
 * SWAPS_FROM_DAYS=all indexes from the PoolManager's deployment (use a dedicated RPC).
 */
const days = process.env.SWAPS_FROM_DAYS ?? "30";
const blocksPerDay = 86_400 / markets.blockTimeSec;
const swapsStart =
  days === "all" ? POOL_MANAGER_START_BLOCK : Math.max(POOL_MANAGER_START_BLOCK, Math.floor(markets.syncedAtBlock - Number(days) * blocksPerDay));

export default createConfig({
  database: process.env.DATABASE_URL ? { kind: "postgres", connectionString: process.env.DATABASE_URL } : { kind: "pglite" },
  chains: {
    robinhood: {
      id: CHAIN_ID,
      rpc: RPC_URL,
      // The public RPC rate-limits; a dedicated endpoint can go much higher.
      maxRequestsPerSecond: Number(process.env.RPC_MAX_RPS ?? 15),
      // Multi-value topic filters (our pool IDs) are capped at 100k blocks per eth_getLogs.
      ethGetLogsBlockRange: 99_000,
    },
  },
  contracts: {
    // Swaps in the tracked Stock Token pools (lib/markets.json, from `pnpm sync-markets`).
    StockSwaps: {
      chain: "robinhood",
      abi: PoolManagerAbi,
      address: POOL_MANAGER,
      startBlock: swapsStart,
      filter: { event: "Swap", args: { id: stockPoolIds } },
    },
    // New pools for Stock Tokens after the sync, reported by /health so the market list can be refreshed.
    NewStockPools: {
      chain: "robinhood",
      abi: PoolManagerAbi,
      address: POOL_MANAGER,
      startBlock: markets.syncedAtBlock,
      filter: [
        { event: "Initialize", args: { currency0: tokenAddresses } },
        { event: "Initialize", args: { currency1: tokenAddresses } },
      ],
    },
  },
});
