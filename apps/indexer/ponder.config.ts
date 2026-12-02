import { createConfig, factory } from "ponder";
import { getAbiItem } from "viem";
import { PoolManagerAbi } from "./abis/PoolManager";
import { ExecutorAbi, ReactiveAbi, VaultAbi, VaultFactoryAbi } from "./abis/Alonq";
import { BASE_SEPOLIA_ID, REACTIVE_CHAIN_ID, vaults } from "./lib/vaults";
import { CHAIN_ID, POOL_MANAGER, POOL_MANAGER_START_BLOCK, RPC_URL } from "./lib/chain";
import { markets, stockPoolIds, tokenAddresses } from "./lib/markets";

/**
 * History window. A full backfill is ~6M swaps; every block with a swap is fetched to learn who traded, which
 * takes days on the public RPC. SWAPS_FROM_DAYS (default 30) starts that many days before now (the chain head);
 * SWAPS_FROM_DAYS=all indexes from the PoolManager's deployment (use a dedicated RPC).
 */
const days = process.env.SWAPS_FROM_DAYS ?? "30";
const blocksPerDay = 86_400 / markets.blockTimeSec;
// The window counts back from now, not from the market sync (which may be weeks old). Now = the chain head, asked of
// the RPC at startup; if it doesn't answer, the market sync's block (an older start, never one past the head).
async function robinhoodHead(): Promise<number> {
  try {
    const res = await fetch(RPC_URL.split(",")[0]!.trim(), {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "curl/8" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
      signal: AbortSignal.timeout(8_000),
    });
    const head = Number.parseInt(((await res.json()) as { result?: string }).result ?? "", 16);
    if (Number.isFinite(head) && head > markets.syncedAtBlock) return head;
  } catch {
    /* fall back */
  }
  return markets.syncedAtBlock;
}
const swapsStart =
  days === "all" ? POOL_MANAGER_START_BLOCK : Math.max(POOL_MANAGER_START_BLOCK, Math.floor((await robinhoodHead()) - Number(days) * blocksPerDay));

export default createConfig({
  // Each chain's backfill runs on its own (no handler reads another chain's tables). But Ponder only starts live
  // indexing once every chain's backfill is done: until the Robinhood swap window (SWAPS_FROM_DAYS) is backfilled,
  // vault activity stops at the block its own backfill reached. Keep that window short on a public RPC.
  ordering: "multichain",
  // PONDER_PGLITE_DIR: a separate local database (e.g. a second instance for browser runs). Default .ponder/pglite.
  database: process.env.DATABASE_URL
    ? { kind: "postgres", connectionString: process.env.DATABASE_URL }
    : { kind: "pglite", ...(process.env.PONDER_PGLITE_DIR ? { directory: process.env.PONDER_PGLITE_DIR } : {}) },
  chains: {
    robinhood: {
      id: CHAIN_ID,
      rpc: RPC_URL,
      // The public RPC rate-limits; a dedicated endpoint can go much higher.
      maxRequestsPerSecond: Number(process.env.RPC_MAX_RPS ?? 15),
      // Multi-value topic filters (our pool IDs) are capped at 100k blocks per eth_getLogs.
      ethGetLogsBlockRange: 99_000,
    },
    // ALONQ's vaults in dev (copy activity). On mainnet they share Robinhood Chain (lib/vaults.ts).
    baseSepolia: {
      id: BASE_SEPOLIA_ID,
      rpc: vaults.chain === "baseSepolia" ? vaults.rpc : "https://sepolia.base.org",
      maxRequestsPerSecond: Number(process.env.VAULTS_RPC_MAX_RPS ?? 15),
      ethGetLogsBlockRange: vaults.getLogsRange,
      // Testnet, so 0 by default: Ponder's finality search otherwise bisects from block 0 when its first guess is a
      // little too new, and the public Base Sepolia RPC has pruned everything before block 50,000,000 ("pruned history
      // unavailable"). VAULTS_REORG_WINDOW (seconds) sets it when using an archive RPC.
      reorgWindow: Number(process.env.VAULTS_REORG_WINDOW ?? 0),
    },
    // Reactive Network (Lasna in dev): AlonqReactive's TransferIgnored, for "received by transfer, not copied".
    reactive: {
      id: vaults.chain === "baseSepolia" ? REACTIVE_CHAIN_ID : 1597,
      rpc: vaults.reactiveRpc,
      maxRequestsPerSecond: Number(process.env.REACTIVE_RPC_MAX_RPS ?? 10),
    },
  },
  contracts: {
    // Swaps in the tracked Stock Token pools (lib/markets.json, from `pnpm sync-markets`).
    StockSwaps: {
      chain: "robinhood",
      abi: PoolManagerAbi,
      address: POOL_MANAGER,
      // STOCKS_FROM=latest: skip the swap backfill (a vaults-only instance); default: the SWAPS_FROM_DAYS window.
      startBlock: process.env.STOCKS_FROM === "latest" ? "latest" : swapsStart,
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
    VaultFactory: { chain: vaults.chain, abi: VaultFactoryAbi, address: vaults.factory, startBlock: vaults.startBlock },
    // Every vault the factory creates.
    Vault: {
      chain: vaults.chain,
      abi: VaultAbi,
      address: factory({ address: vaults.factory, event: getAbiItem({ abi: VaultFactoryAbi, name: "VaultCreated" }), parameter: "vault" }),
      startBlock: vaults.startBlock,
    },
    Executor: { chain: vaults.chain, abi: ExecutorAbi, address: vaults.executor, startBlock: vaults.startBlock },
    Reactive: { chain: "reactive", abi: ReactiveAbi, address: vaults.reactive, startBlock: vaults.reactiveStartBlock },
  },
});
