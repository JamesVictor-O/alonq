/**
 * Uniswap v4 swap → trade, as pure functions (unit-tested in pricing.test.ts).
 *
 * - sqrtPriceX96² is the price of currency0 in units of currency1 (raw). In human units:
 *   price0in1 = (sqrtPriceX96 / 2^96)² × 10^(decimals0 − decimals1).
 * - Swap amounts are the swapper's balance deltas: positive = the swapper received that currency. Receiving
 *   the Stock Token is a buy; paying it is a sell.
 * - Pool liquidity in USD: the in-range virtual reserves L / √P (currency0) and L · √P (currency1), valued
 *   at the pool price. An approximation of depth near the current price, used only for liquidity impact.
 */

export interface PoolSide {
  tokenIs0: boolean;
  decimals0: number;
  decimals1: number;
}

const Q96 = 2 ** 96;

/** Price of one whole currency0 in currency1, human units. */
export function price0in1(sqrtPriceX96: bigint, decimals0: number, decimals1: number): number {
  const s = Number(sqrtPriceX96) / Q96;
  return s * s * 10 ** (decimals0 - decimals1);
}

/** Price of one whole Stock Token in the quote currency, from the pool's post-swap sqrtPrice. */
export function tokenPriceInQuote(sqrtPriceX96: bigint, p: PoolSide): number {
  const p01 = price0in1(sqrtPriceX96, p.decimals0, p.decimals1);
  return p.tokenIs0 ? p01 : 1 / p01;
}

/** How far (as a ratio) the pool's post-swap price may sit from the fill price before it's distrusted. */
export const MAX_MARK_DRIFT = 2;

/**
 * The price to mark a token at after a swap. Normally the pool's post-swap price, but when the swap emptied the
 * in-range liquidity (L = 0) the tick runs to the edge of the next initialized range, so √P is meaningless
 * (seen: a $158 USO fill leaving √P worth $3e50). Then, or when the pool price is far from the fill, use the
 * fill price; with no fill to fall back on, there is no usable price (null).
 */
export function markPrice(poolPrice: number, liquidity: bigint, fillPrice: number | null): number | null {
  const sane = liquidity > 0n && Number.isFinite(poolPrice) && poolPrice > 0;
  if (fillPrice === null) return sane ? poolPrice : null;
  if (!sane) return fillPrice;
  const ratio = poolPrice / fillPrice;
  return ratio > MAX_MARK_DRIFT || ratio < 1 / MAX_MARK_DRIFT ? fillPrice : poolPrice;
}

/** ETH in USD from an ETH/USDG pool (currency0 = native ETH, 18 decimals; currency1 = USDG, 6). */
export const ethUsdFromPool = (sqrtPriceX96: bigint) => price0in1(sqrtPriceX96, 18, 6);

export interface SwapTrade {
  side: "buy" | "sell";
  /** Whole tokens. */
  qty: number;
  /** Execution price in the quote currency per token. */
  priceInQuote: number;
}

/** The trade a swap represents for the swapper, or null if it moved no tokens. */
export function tradeFromSwap(amount0: bigint, amount1: bigint, p: PoolSide): SwapTrade | null {
  const tokenDelta = p.tokenIs0 ? amount0 : amount1;
  const quoteDelta = p.tokenIs0 ? amount1 : amount0;
  if (tokenDelta === 0n || quoteDelta === 0n) return null;
  const tokenDec = p.tokenIs0 ? p.decimals0 : p.decimals1;
  const quoteDec = p.tokenIs0 ? p.decimals1 : p.decimals0;
  const qty = Math.abs(Number(tokenDelta)) / 10 ** tokenDec;
  const quote = Math.abs(Number(quoteDelta)) / 10 ** quoteDec;
  return { side: tokenDelta > 0n ? "buy" : "sell", qty, priceInQuote: quote / qty };
}

/** USD value of the in-range virtual reserves. */
export function poolLiquidityUsd(liquidity: bigint, sqrtPriceX96: bigint, p: PoolSide, tokenUsd: number, quoteUsd: number): number {
  const s = Number(sqrtPriceX96) / Q96;
  if (s === 0) return 0;
  const reserve0 = Number(liquidity) / s / 10 ** p.decimals0;
  const reserve1 = (Number(liquidity) * s) / 10 ** p.decimals1;
  const usd0 = p.tokenIs0 ? tokenUsd : quoteUsd;
  const usd1 = p.tokenIs0 ? quoteUsd : tokenUsd;
  return reserve0 * usd0 + reserve1 * usd1;
}

/** Code that only delegates an EOA (EIP-7702: 0xef0100 + address) still belongs to a person's wallet. */
export const isContractCode = (code: string | undefined | null) => !!code && code !== "0x" && !code.toLowerCase().startsWith("0xef0100");
