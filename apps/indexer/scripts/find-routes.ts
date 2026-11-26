/**
 * Picks each Stock Token's buy and sell route with Uniswap's V4Quoter on Robinhood Chain: every candidate path in
 * contracts/config/robinhood-route-candidates.json (`pnpm route-candidates`) is quoted for a $25 buy and for
 * selling $25 of the token (at the Chainlink price), with one read-only call each. The best of each goes to
 * contracts/config/routes/<SYMBOL>.json as the adapter's route format (ABI-encoded PoolKey[]), with how far its
 * price is from Chainlink. The fork test `UniswapV4Adapter.fork.t.sol` then checks the winners with real swaps.
 *
 *   pnpm find-routes    (repo root; runs from apps/indexer, which has viem)
 *
 * Env: ROBINHOOD_RPC (default: the public RPC).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, decodeAbiParameters, http, parseAbi, type Address, type Hex } from "viem";

const ROOT = new URL("../../../", import.meta.url).pathname;
const RPC = process.env.ROBINHOOD_RPC ?? "https://rpc.mainnet.chain.robinhood.com";
const QUOTER = "0x8dc178efb8111bb0973dd9d722ebeff267c98f94"; // Uniswap v4 deployments page, Robinhood Chain (4663)
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as Address;
const USD_IN = 25_000_000n;
/** A route further than this from Chainlink is dust or a broken pool, not a route (the guard's hard cap is 5%). */
const SANE_BPS = 500n;

const client = createPublicClient({ transport: http(RPC, { batch: { batchSize: 8, wait: 50 }, retryCount: 4 }) });

const quoterAbi = parseAbi([
  "struct PathKey { address intermediateCurrency; uint24 fee; int24 tickSpacing; address hooks; bytes hookData; }",
  "struct QuoteExactParams { address exactCurrency; PathKey[] path; uint128 exactAmount; }",
  "function quoteExactInput(QuoteExactParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);
const feedAbi = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)", "function decimals() view returns (uint8)"]);
const poolKeys = [
  {
    type: "tuple[]",
    components: [
      { name: "currency0", type: "address" },
      { name: "currency1", type: "address" },
      { name: "fee", type: "uint24" },
      { name: "tickSpacing", type: "int24" },
      { name: "hooks", type: "address" },
    ],
  },
] as const;

type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
type Candidates = { tokens: { symbol: string; token: Address; labels: string[]; routes: Hex[] }[] };
type Feeds = { feeds: { symbol: string; token: Address; feed: Address }[] };

const read = <T>(p: string) => JSON.parse(readFileSync(ROOT + p, "utf8")) as T;
const lower = (a: string) => a.toLowerCase();

/** The adapter's route (PoolKey[]) as the Quoter's path, starting from `from`. */
function toPath(keys: readonly PoolKey[], from: Address) {
  let current = lower(from);
  return keys.map((k) => {
    const next = lower(k.currency0) === current ? k.currency1 : k.currency0;
    current = lower(next);
    return { intermediateCurrency: next, fee: k.fee, tickSpacing: k.tickSpacing, hooks: k.hooks, hookData: "0x" as Hex };
  });
}

async function quote(keys: readonly PoolKey[], from: Address, amount: bigint): Promise<bigint> {
  try {
    const { result } = await client.simulateContract({
      address: QUOTER,
      abi: quoterAbi,
      functionName: "quoteExactInput",
      args: [{ exactCurrency: from, path: toPath(keys, from), exactAmount: amount }],
    });
    return result[0];
  } catch {
    return 0n; // no liquidity on this path (or a pool that can't take the size)
  }
}

const usd = (x: bigint) => `$${(Number(x) / 1e6).toFixed(2)}`;
/** Signed distance from the feed in basis points: a buy above it, or a sell below it, costs the follower. */
const bpsOf = (price: bigint, feed: bigint) => ((price - feed) * 10_000n) / feed;
const fmtBps = (b: bigint) => `${b >= 0n ? "+" : ""}${b}`;

async function main() {
  const candidates = read<Candidates>("contracts/config/robinhood-route-candidates.json");
  const feeds = read<Feeds>("contracts/config/robinhood-feeds.json");
  mkdirSync(`${ROOT}contracts/config/routes`, { recursive: true });

  for (const c of candidates.tokens) {
    const f = feeds.feeds.find((x) => x.symbol === c.symbol)!;
    const [round, dec] = await Promise.all([
      client.readContract({ address: f.feed, abi: feedAbi, functionName: "latestRoundData" }),
      client.readContract({ address: f.feed, abi: feedAbi, functionName: "decimals" }),
    ]);
    const feed = (round[1] * 1_000_000n) / 10n ** BigInt(dec); // USDG units per token
    const decoded = c.routes.map((r) => decodeAbiParameters(poolKeys, r)[0] as readonly PoolKey[]);

    // Buy: most tokens for $25. Sell: most USDG for $25 of tokens (at the feed price), back along each path.
    const sellAmount = (USD_IN * 10n ** 18n) / feed;
    const buys = await Promise.all(decoded.map((k) => quote(k, USDG, USD_IN)));
    const sells = await Promise.all(decoded.map((k) => quote([...k].reverse(), c.token, sellAmount)));
    const b = buys.indexOf(buys.reduce((m, x) => (x > m ? x : m), 0n));
    const s = sells.indexOf(sells.reduce((m, x) => (x > m ? x : m), 0n));

    const buyPrice = buys[b] > 0n ? (USD_IN * 10n ** 18n) / buys[b] : 0n;
    const sellPrice = (sells[s] * 10n ** 18n) / sellAmount;
    const buyBps = buyPrice > 0n ? bpsOf(buyPrice, feed) : 10_000n;
    const sellBps = bpsOf(sellPrice, feed);
    const abs = (x: bigint) => (x < 0n ? -x : x);
    if (buys[b] === 0n || sells[s] === 0n || abs(buyBps) > SANE_BPS || abs(sellBps) > SANE_BPS) {
      console.log(`${c.symbol.padEnd(6)} no usable route (no liquidity, or more than 5% from Chainlink): not listed`);
      const none = { token: c.token, buyLabel: "none", sellRoute: "0x" };
      writeFileSync(`${ROOT}contracts/config/routes/${c.symbol}.json`, `${JSON.stringify(none, null, 2)}\n`);
      continue;
    }
    // The adapter's sell route is the PoolKey[] in sell order (the reverse of the buy-direction candidate).
    const sellKeys = [...decoded[s]].reverse();
    const out = {
      token: c.token,
      feedPrice: feed.toString(),
      buyLabel: c.labels[b],
      buyRoute: c.routes[b],
      buyPrice: buyPrice.toString(),
      sellLabel: c.labels[s],
      sellRoute: encodeKeys(sellKeys),
      sellPrice: sellPrice.toString(),
      buyBps: Number(buyBps),
      sellBps: Number(sellBps),
    };
    writeFileSync(`${ROOT}contracts/config/routes/${c.symbol}.json`, `${JSON.stringify(out, null, 2)}\n`);
    console.log(
      `${c.symbol.padEnd(6)} feed ${usd(feed).padStart(9)}  buy ${usd(buyPrice).padStart(9)} ${fmtBps(buyBps).padStart(5)} bps (${c.labels[b]})  sell ${usd(sellPrice).padStart(9)} ${fmtBps(sellBps).padStart(5)} bps (${c.labels[s]})`,
    );
  }
}

/** abi.encode(PoolKey[]) for the adapter. */
function encodeKeys(keys: readonly PoolKey[]): Hex {
  const w = (h: string) => h.replace(/^0x/, "").toLowerCase().padStart(64, "0");
  const n = (x: number) => (x < 0 ? (2n ** 256n + BigInt(x)).toString(16) : x.toString(16)).padStart(64, "0");
  let s = w("20") + n(keys.length);
  for (const k of keys) s += w(k.currency0) + w(k.currency1) + n(k.fee) + n(k.tickSpacing) + w(k.hooks);
  return `0x${s}`;
}

main();
