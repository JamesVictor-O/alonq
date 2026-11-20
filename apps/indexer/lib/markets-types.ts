import type { Address, Hex } from "viem";

export interface StockToken {
  symbol: string;
  name: string;
  address: Address;
  decimals: number;
  active: boolean;
  isin: string | null;
}

export interface MarketPool {
  id: Hex;
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
  /** The Stock Token's symbol, or null for an ETH/USDG pool. */
  symbol: string | null;
  tokenIs0: boolean;
  quote: "ETH" | "USDG";
  /** Known when found from an Initialize event; null when found by probing the pool's ID. */
  initBlock: number | null;
  /** In-range liquidity when synced (decimal string), for reference. */
  liquidity?: string;
}

export interface Markets {
  generatedAt: string;
  /** Average seconds per block at sync time. */
  blockTimeSec: number;
  source: string;
  chainId: number;
  poolManager: Address;
  syncedAtBlock: number;
  tokens: StockToken[];
  pools: MarketPool[];
}
