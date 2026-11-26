/**
 * Every candidate swap path for each token in contracts/config/robinhood-feeds.json, from the Uniswap v4 pools in
 * apps/indexer/lib/markets.json: each direct USDG pool, and each token/ETH pool behind each ETH/USDG pool.
 * Written to contracts/config/robinhood-route-candidates.json as ABI-encoded PoolKey[] (the adapter's route
 * format), buy direction (USDG → token); the fork run tries each one and its reverse.
 *
 *   pnpm route-candidates
 *   FIND_ROUTES=1 forge test --match-contract FindRoutes -vv     # in contracts/: picks the best per token
 */
import { readFileSync, writeFileSync } from "node:fs";

type Pool = { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string; symbol: string | null; quote: string };
type PoolKey = { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string };

const ZERO = "0x0000000000000000000000000000000000000000";
const markets = JSON.parse(readFileSync("apps/indexer/lib/markets.json", "utf8")) as { pools: Pool[] };
const feeds = JSON.parse(readFileSync("contracts/config/robinhood-feeds.json", "utf8")) as { feeds: { symbol: string; token: string }[] };

const word = (hex: string) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const num = (n: number) => (n < 0 ? (BigInt(2) ** 256n + BigInt(n)).toString(16) : n.toString(16)).padStart(64, "0");

/** abi.encode(PoolKey[]): offset, length, then 5 static words per key. */
function encode(path: PoolKey[]): string {
  let out = word("20") + num(path.length);
  for (const k of path) out += word(k.currency0) + word(k.currency1) + num(k.fee) + num(k.tickSpacing) + word(k.hooks);
  return `0x${out}`;
}

const key = (p: Pool): PoolKey => ({ currency0: p.currency0, currency1: p.currency1, fee: p.fee, tickSpacing: p.tickSpacing, hooks: p.hooks });
const unhooked = (p: Pool) => p.hooks === ZERO;
const ethUsdg = markets.pools.filter((p) => p.symbol === null && p.quote === "USDG" && unhooked(p));

const out = feeds.feeds.map((f) => {
  const pools = markets.pools.filter((p) => p.symbol === f.symbol && unhooked(p));
  const paths: { label: string; route: string }[] = [];
  for (const p of pools.filter((p) => p.quote === "USDG")) paths.push({ label: `USDG ${p.fee / 10_000}%`, route: encode([key(p)]) });
  for (const p of pools.filter((p) => p.quote === "ETH"))
    for (const e of ethUsdg) paths.push({ label: `USDG ${e.fee / 10_000}% > ETH ${p.fee / 10_000}%`, route: encode([key(e), key(p)]) });
  return { symbol: f.symbol, token: f.token, labels: paths.map((p) => p.label), routes: paths.map((p) => p.route) };
});

writeFileSync("contracts/config/robinhood-route-candidates.json", `${JSON.stringify({ tokens: out }, null, 2)}\n`);
console.log(out.map((t) => `${t.symbol}: ${t.routes.length}`).join("  "));
