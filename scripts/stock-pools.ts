/**
 * Writes contracts/config/robinhood-pools.json: every Uniswap v4 pool on Robinhood Chain that trades an official Stock
 * Token, from the indexer's market sync (apps/indexer/lib/markets.json, `pnpm --filter indexer sync-markets`). The
 * mainnet deploy registers the listed tokens' pools with AlonqReactive.setPools: a leader's transfer is copied only when
 * its transaction swapped the token in one of them.
 *
 *   pnpm stock-pools
 */
import { readFileSync, writeFileSync } from "node:fs";

type Pool = { id: string; currency0: string; currency1: string; tokenIs0: boolean; symbol: string | null };
type Markets = { chainId: number; poolManager: string; tokens: { address: string; symbol: string }[]; pools: Pool[] };

const markets = JSON.parse(readFileSync("apps/indexer/lib/markets.json", "utf8")) as Markets;
const tokens = new Map(markets.tokens.map((t) => [t.address.toLowerCase(), t.symbol]));
const pools = markets.pools
  .map((p) => ({ id: p.id, token: p.tokenIs0 ? p.currency0 : p.currency1, tokenIs0: p.tokenIs0 }))
  .filter((p) => tokens.has(p.token.toLowerCase()))
  .map((p) => ({ id: p.id, symbol: tokens.get(p.token.toLowerCase())!, token: p.token, tokenIs0: p.tokenIs0 }))
  .sort((a, b) => a.symbol.localeCompare(b.symbol) || a.id.localeCompare(b.id));

const out = {
  _source: "apps/indexer/lib/markets.json (pnpm stock-pools). Uniswap v4 pools that trade an official Stock Token.",
  chainId: markets.chainId,
  poolManager: markets.poolManager,
  // Fields in alphabetical order, as forge's vm.parseJson decodes them.
  pools: pools.map(({ id, symbol, token, tokenIs0 }) => ({ id, symbol, token, tokenIs0 })),
};
writeFileSync("contracts/config/robinhood-pools.json", `${JSON.stringify(out, null, 2)}\n`);
console.log(`${pools.length} Stock Token pools for ${new Set(pools.map((p) => p.symbol)).size} tokens`);
