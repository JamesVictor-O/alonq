import type { Address, Hex } from "viem";
import data from "./markets.json";
import type { Markets, MarketPool, StockToken } from "./markets-types";
import { ETH, USDG } from "./chain";

export const markets = data as Markets;

const tokensByAddress = new Map(markets.tokens.map((t) => [t.address.toLowerCase(), t]));
export const poolsById = new Map<string, MarketPool>(markets.pools.map((p) => [p.id.toLowerCase(), p]));
export const stockPoolIds = markets.pools.map((p) => p.id as Hex);
export const tokenAddresses = markets.tokens.map((t) => t.address as Address);

export const tokenBySymbol = (symbol: string): StockToken | undefined => markets.tokens.find((t) => t.symbol === symbol);
export const tokenByAddress = (a: string): StockToken | undefined => tokensByAddress.get(a.toLowerCase());

export function decimalsOf(currency: string): number {
  const c = currency.toLowerCase();
  if (c === ETH.toLowerCase()) return 18;
  if (c === USDG.toLowerCase()) return 6;
  return tokenByAddress(c)?.decimals ?? 18;
}

/** The ETH/USDG pool used to price ETH: the deepest one at sync time. */
export const ethUsdPoolId = [...markets.pools]
  .filter((p) => p.symbol === null)
  .sort((a, b) => Number(BigInt(b.liquidity ?? "0") - BigInt(a.liquidity ?? "0")))[0]?.id.toLowerCase();
