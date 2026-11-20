/**
 * Writes lib/markets.json: the official Stock Token list and every hookless Uniswap v4 pool at the standard fee
 * tiers that pairs one of them with native ETH or USDG, plus the ETH/USDG pool(s) used to price ETH. Re-run when Robinhood lists new tokens or
 * new pools appear (the indexer's /health endpoint reports untracked Stock Token pools).
 *
 *   pnpm --filter indexer sync-markets
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createPublicClient, encodeAbiParameters, getAddress, http, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { robinhood } from "viem/chains";
import { ASSETS_API, CHAIN_ID, ETH, POOL_MANAGER, RPC_URL, USDG } from "../lib/chain";
import type { Markets, MarketPool, StockToken } from "../lib/markets-types";

const client = createPublicClient({ chain: robinhood, transport: http(RPC_URL, { retryCount: 6, retryDelay: 2_000, timeout: 60_000 }) });

/**
 * Fee / tick-spacing pairs to probe. v4 pool IDs are hashes of their keys, so a pool can be found by computing
 * its ID and reading its state, without scanning history (the public RPC limits multi-address log queries to
 * 100k blocks, too slow over 118M). Hooked pools and unusual tiers are caught later: the indexer watches new
 * Initialize events for Stock Tokens and /health lists any pool it isn't tracking.
 */
const TIERS: ReadonlyArray<readonly [number, number]> = [
  [100, 1],
  [500, 10],
  [3000, 60],
  [10000, 200],
];
const NO_HOOKS: Address = "0x0000000000000000000000000000000000000000";
const POOLS_SLOT = 6n;

interface Asset {
  tokenSymbol: string;
  tokenName: string;
  tokenDecimals: number;
  status: string;
  isin?: string;
  deployments: Array<{ contractAddress: string; chainId: number }>;
}

async function tokens(): Promise<StockToken[]> {
  let res: Response | null = null;
  for (let attempt = 0; !res; attempt++) {
    try {
      res = await fetch(ASSETS_API, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (attempt >= 4) throw new Error(`${ASSETS_API} unreachable: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 2_000 * 2 ** attempt));
    }
  }
  if (!res.ok) throw new Error(`${ASSETS_API} answered ${res.status}`);
  const { assets } = (await res.json()) as { assets: Asset[] };
  return assets
    .flatMap((a) =>
      a.deployments
        .filter((d) => d.chainId === CHAIN_ID)
        .map((d) => ({
          symbol: a.tokenSymbol,
          name: a.tokenName.replace(/\s*•\s*Robinhood Token$/, ""),
          address: getAddress(d.contractAddress),
          decimals: a.tokenDecimals,
          active: a.status === "ASSET_STATUS_ACTIVE",
          isin: a.isin ?? null,
        })),
    )
    .sort((x, y) => x.symbol.localeCompare(y.symbol));
}

export function poolId(currency0: Address, currency1: Address, fee: number, tickSpacing: number, hooks: Address): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [currency0, currency1, fee, tickSpacing, hooks],
    ),
  );
}

/** Pool.State in the PoolManager: slot0 at +0, liquidity at +3. */
const stateSlot = (id: Hex, offset: bigint) =>
  toHex(BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [id, POOLS_SLOT]))) + offset, { size: 32 });

const extsload = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);

async function main() {
  const list = await tokens();
  console.log(`${list.length} Stock Tokens on Robinhood Chain from ${ASSETS_API}`);
  const head = await client.getBlockNumber();
  const sorted = (x: Address, y: Address): [Address, Address] => (BigInt(x) < BigInt(y) ? [x, y] : [y, x]);

  // Every token against ETH and USDG at each tier, plus ETH/USDG itself.
  const candidates: Array<Omit<MarketPool, "initBlock"> & { initBlock: null }> = [];
  for (const [fee, tickSpacing] of TIERS) {
    candidates.push({ id: poolId(ETH, USDG, fee, tickSpacing, NO_HOOKS), currency0: ETH, currency1: USDG, fee, tickSpacing, hooks: NO_HOOKS, symbol: null, tokenIs0: false, quote: "USDG", initBlock: null });
    for (const t of list)
      for (const quote of ["ETH", "USDG"] as const) {
        const [c0, c1] = sorted(quote === "ETH" ? ETH : USDG, t.address);
        candidates.push({ id: poolId(c0, c1, fee, tickSpacing, NO_HOOKS), currency0: c0, currency1: c1, fee, tickSpacing, hooks: NO_HOOKS, symbol: t.symbol, tokenIs0: c0 === t.address, quote, initBlock: null });
      }
  }
  console.log(`Checking ${candidates.length} candidate pools at block ${head}…`);
  const pools: MarketPool[] = [];
  const BATCH = 400;
  for (let i = 0; i < candidates.length; i += BATCH) {
    const chunk = candidates.slice(i, i + BATCH);
    const res = await client.multicall({
      contracts: chunk.flatMap((c) => [
        { address: POOL_MANAGER, abi: extsload, functionName: "extsload", args: [stateSlot(c.id, 0n)] } as const,
        { address: POOL_MANAGER, abi: extsload, functionName: "extsload", args: [stateSlot(c.id, 3n)] } as const,
      ]),
      blockNumber: head,
    });
    chunk.forEach((c, k) => {
      const slot0 = res[2 * k].result;
      const liquidity = res[2 * k + 1].result;
      const sqrtPrice = slot0 ? BigInt(slot0) & ((1n << 160n) - 1n) : 0n;
      if (sqrtPrice > 0n) pools.push({ ...c, liquidity: liquidity ? (BigInt(liquidity) & ((1n << 128n) - 1n)).toString() : "0" });
    });
    process.stdout.write(`\r  ${Math.min(i + BATCH, candidates.length)} of ${candidates.length} checked, ${pools.length} pools found   `);
  }
  process.stdout.write("\n");
  pools.sort((a, b) => (a.symbol ?? "").localeCompare(b.symbol ?? "") || a.fee - b.fee);

  // Average block time over the last ~1M blocks, so `SWAPS_FROM_DAYS` can become a block number.
  const [now, then] = await Promise.all([client.getBlock({ blockNumber: head }), client.getBlock({ blockNumber: head - 1_000_000n })]);
  const blockTimeSec = Number(now.timestamp - then.timestamp) / 1_000_000;

  const markets: Markets = {
    generatedAt: new Date().toISOString(),
    blockTimeSec,
    source: ASSETS_API,
    chainId: CHAIN_ID,
    poolManager: POOL_MANAGER,
    syncedAtBlock: Number(head),
    tokens: list,
    pools,
  };
  const file = path.join(import.meta.dirname, "..", "lib", "markets.json");
  await writeFile(file, `${JSON.stringify(markets, null, 2)}\n`);
  const withPools = new Set(pools.map((p) => p.symbol).filter(Boolean));
  console.log(`${pools.length} pools (${pools.filter((p) => p.symbol === null).length} ETH/USDG), covering ${withPools.size} of ${list.length} tokens → ${file}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
