/**
 * The copy engine's maths, mirroring the contracts exactly (contracts/src/libraries/PriceGuard.sol and
 * AlonqVault._buySize / _copySell), so the app's examples, its validation and the leader profile's
 * copied-PnL simulation agree with what a vault really does. Integer maths in USDG units (6 decimals) and
 * raw token units, like Solidity; the tests replay the Foundry scenarios.
 */

export const BPS = 10_000n;
export const WAD = 10n ** 18n;
/** RulesLib.MAX_GUARD_BPS: no guard may be wider than 5%. */
export const MAX_GUARD_BPS = 500;
/** AlonqConfig.maxHeldAge default: a held price can be used for 72 hours (covers a weekend). */
export const MAX_HELD_AGE_SEC = 72 * 3600;
/** TokenRegistry.DEFAULT_LIVE_STALENESS. */
export const LIVE_STALENESS_SEC = 3600;

export type GuardMode = "live" | "held";

/** PriceGuard.NY_OFFSET: New York as UTC-5 (EST), fixed, exactly like the contract. */
const NY_OFFSET_SEC = 5 * 3600;
const SESSION_HOUR = 20;

/** PriceGuard.weekendClosed: the 24/5 session is closed from Friday 20:00 to Sunday 20:00, New York. */
export function weekendClosed(unixSec: number): boolean {
  const t = unixSec - NY_OFFSET_SEC;
  const day = (Math.floor(t / 86_400) + 4) % 7; // 0 = Sunday
  const hour = Math.floor((t % 86_400) / 3600);
  return (day === 5 && hour >= SESSION_HOUR) || day === 6 || (day === 0 && hour < SESSION_HOUR);
}

/** The last moment before `unixSec` when the session was open: where a held weekend price comes from. */
export function lastOpenBefore(unixSec: number): number {
  let t = unixSec;
  for (let i = 0; i < 60 && weekendClosed(t); i++) t -= 3600;
  return t;
}

/**
 * PriceGuard.mode: LIVE while the session is open and the feed is younger than its live window; HELD on the
 * weekend or when older than that; stale (null) beyond maxHeldAge.
 */
export function guardMode(
  ageSec: number,
  liveStalenessSec = LIVE_STALENESS_SEC,
  maxHeldAgeSec = MAX_HELD_AGE_SEC,
  closed = false,
): GuardMode | null {
  if (ageSec > maxHeldAgeSec) return null;
  if (closed || ageSec > liveStalenessSec) return "held";
  return "live";
}

/** USD value (USDG units) of `amount` raw token units at `price` (USDG units per whole token). */
export const value = (amount: bigint, price: bigint, decimals: number) => (amount * price) / 10n ** BigInt(decimals);

/** Fewest tokens a buy of `usdIn` may return: usdIn / (price × (1 + guard)). */
export const minTokensOut = (usdIn: bigint, price: bigint, decimals: number, guardBps: number) =>
  (usdIn * 10n ** BigInt(decimals) * BPS) / (price * (BPS + BigInt(guardBps)));

/** Least USDG a sale may return: tokensIn × price × (1 − guard). */
export const minUsdOut = (tokensIn: bigint, price: bigint, decimals: number, guardBps: number) =>
  (value(tokensIn, price, decimals) * (BPS - BigInt(guardBps))) / BPS;

/** How far a fill was from the reference, against the follower, in bps (0 when better). */
export const deviationBps = (reference: bigint, got: bigint) => (reference === 0n || got >= reference ? 0n : ((reference - got) * BPS) / reference);

export type SizingRules = {
  copyBps: number;
  maxPerTradeUsd: bigint;
  maxPerStockBps: number;
  minTradeUsd: bigint;
  /** Only copy leader buys of at least this much; 0 (or absent) = off. */
  minLeaderTradeUsd?: bigint;
};
export type BuySkip = "LeaderTradeSmall" | "TooSmall" | "PerTradeCap" | "StockLimit" | "NoCash";

/**
 * AlonqVault._buySize: min(leaderUsd × copyBps, maxPerTradeUsd, room under the per-stock cap, cash less the
 * fee). Under minTradeUsd the copy is skipped, naming the constraint that made it too small.
 */
export function buySize(
  r: SizingRules,
  leaderUsd: bigint,
  vault: { value: bigint; inStock: bigint; cash: bigint; fee?: bigint },
): { size: bigint; skip: BuySkip | null } {
  if (leaderUsd < (r.minLeaderTradeUsd ?? 0n)) return { size: 0n, skip: "LeaderTradeSmall" };
  let size = (leaderUsd * BigInt(r.copyBps)) / BPS;
  if (size < r.minTradeUsd) return { size: 0n, skip: "TooSmall" };
  if (size > r.maxPerTradeUsd) {
    size = r.maxPerTradeUsd;
    if (size < r.minTradeUsd) return { size: 0n, skip: "PerTradeCap" };
  }
  const cap = (vault.value * BigInt(r.maxPerStockBps)) / BPS;
  const room = cap > vault.inStock ? cap - vault.inStock : 0n;
  if (size > room) {
    size = room;
    if (size < r.minTradeUsd) return { size: 0n, skip: "StockLimit" };
  }
  const fee = vault.fee ?? 0n;
  const spendable = vault.cash > fee ? vault.cash - fee : 0n;
  if (size > spendable) {
    size = spendable;
    if (size < r.minTradeUsd) return { size: 0n, skip: "NoCash" };
  }
  return { size, skip: null };
}

/**
 * AlonqVault._copySell: the same fraction of the position the leader sold (raw balances; a uiMultiplier
 * change doesn't move them). If the rest would be under the minimum, sell everything (no dust); if the sale
 * itself is under it, skip.
 */
export function sellAmount(
  balance: bigint,
  fractionWad: bigint,
  price: bigint,
  decimals: number,
  minTradeUsd: bigint,
): { amount: bigint; skip: "NotHeld" | "TooSmall" | null } {
  if (balance === 0n) return { amount: 0n, skip: "NotHeld" };
  const f = fractionWad > WAD ? WAD : fractionWad;
  const amount = (balance * f) / WAD;
  if (value(balance - amount, price, decimals) < minTradeUsd) return { amount: balance, skip: null };
  if (value(amount, price, decimals) < minTradeUsd) return { amount: 0n, skip: "TooSmall" };
  return { amount, skip: null };
}

/** AlonqExecutor._value for a sell: amount / (balance after the sale + amount). */
export const soldFraction = (amount: bigint, balanceAfter: bigint) => (amount === 0n ? 0n : (amount * WAD) / (balanceAfter + amount));

/**
 * Whether a copied buy at `fillPrice` passes the guard against the reference price: the swap gets
 * usd / fillPrice tokens and must get at least minTokensOut. Floating point, for simulations over prices
 * that aren't onchain integers.
 */
export function buyPasses(fillPrice: number, referencePrice: number, guardBps: number): boolean {
  return fillPrice <= referencePrice * (1 + guardBps / 10_000) + 1e-12;
}

export function sellPasses(fillPrice: number, referencePrice: number, guardBps: number): boolean {
  return fillPrice >= referencePrice * (1 - guardBps / 10_000) - 1e-12;
}
