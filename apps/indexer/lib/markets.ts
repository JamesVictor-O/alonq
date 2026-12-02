import { encodeAbiParameters, keccak256, zeroAddress, type Address, type Hex } from "viem";
import data from "./markets.json";
import dev from "../../../contracts/deployments/dev-base-sepolia-lasna.json";
import type { Markets, MarketPool, StockToken } from "./markets-types";
import { ETH, USDG } from "./chain";
import { vaults } from "./vaults";

/**
 * Where the trader rankings come from. With the vaults on the testnet (the default), the testnet: the leaders people
 * can copy there trade the mock Stock Tokens on the dev venue, so ranking Robinhood mainnet wallets would show
 * traders nobody can follow (and backfilling mainnet swaps holds up the vaults' live indexing). RANKINGS_CHAIN=robinhood
 * ranks Robinhood Chain's real Stock Token traders instead (lib/markets.json).
 */
export const rankingsChain: "robinhood" | "baseSepolia" =
  vaults.chain === "robinhood" || process.env.RANKINGS_CHAIN === "robinhood" ? "robinhood" : "baseSepolia";

/**
 * The testnet's market: the dev deployment's mock NVDA and TSLA on its MockVenue, which emits Uniswap v4's Swap with
 * the swapper's deltas (currency0 = USDG, currency1 = the token) for pool id keccak256(abi.encode(token)).
 */
function testnetMarkets(): Markets {
  const stocks: [string, string, Address][] = [
    ["NVDA", "NVIDIA (test)", dev.nvda as Address],
    ["TSLA", "Tesla (test)", dev.tsla as Address],
  ];
  return {
    generatedAt: new Date().toISOString(),
    blockTimeSec: 2,
    source: "contracts/deployments/dev-base-sepolia-lasna.json",
    chainId: 84_532,
    poolManager: dev.venue as Address,
    syncedAtBlock: dev.destStartBlock,
    tokens: stocks.map(([symbol, name, address]) => ({ symbol, name, address, decimals: 18, active: true, isin: null })),
    pools: stocks.map(([symbol, , address]) => ({
      id: keccak256(encodeAbiParameters([{ type: "address" }], [address])),
      currency0: dev.usdg as Address,
      currency1: address,
      fee: 0,
      tickSpacing: 0,
      hooks: zeroAddress,
      symbol,
      tokenIs0: false,
      quote: "USDG",
      initBlock: null,
    })),
  };
}

export const markets: Markets = rankingsChain === "baseSepolia" ? testnetMarkets() : (data as Markets);

const tokensByAddress = new Map(markets.tokens.map((t) => [t.address.toLowerCase(), t]));
export const poolsById = new Map<string, MarketPool>(markets.pools.map((p) => [p.id.toLowerCase(), p]));
export const stockPoolIds = markets.pools.map((p) => p.id as Hex);
export const tokenAddresses = markets.tokens.map((t) => t.address as Address);

export const tokenBySymbol = (symbol: string): StockToken | undefined => markets.tokens.find((t) => t.symbol === symbol);
export const tokenByAddress = (a: string): StockToken | undefined => tokensByAddress.get(a.toLowerCase());

export function decimalsOf(currency: string): number {
  const c = currency.toLowerCase();
  if (c === ETH.toLowerCase()) return 18;
  if (c === USDG.toLowerCase() || c === dev.usdg.toLowerCase()) return 6;
  return tokenByAddress(c)?.decimals ?? 18;
}

/** The ETH/USDG pool used to price ETH: the deepest one at sync time (none on the testnet). */
export const ethUsdPoolId = [...markets.pools]
  .filter((p) => p.symbol === null)
  .sort((a, b) => Number(BigInt(b.liquidity ?? "0") - BigInt(a.liquidity ?? "0")))[0]?.id.toLowerCase();
