/**
 * Copy activity from contract events, in plain words. The indexer stores the events; these functions say
 * what they mean. Nothing here invents a reason the contracts didn't emit.
 *
 * Sources (contracts/src): AlonqVault CopyExecuted / CopySkipped(reason) / StopTriggered / Closed, and
 * AlonqExecutor TradeProcessed(tradeId, leader, …, valueOrFraction) for the leader's side of each trade.
 */

/** AlonqTypes.SkipReason, in declaration order. */
export const SKIP_REASONS = [
  "None",
  "Paused",
  "Stopped",
  "TokenNotListed",
  "MarketClosed",
  "PriceBand",
  "Exposure",
  "TooSmall",
  "NoBalance",
  "Cooldown",
  "SwapFailed",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export type ActivityKind = "copied" | "skipped" | "stop" | "closed";

/** One row as the indexer serves it. Amounts are integer strings in token units. */
export type ActivityRow = {
  id: string;
  vault: `0x${string}`;
  leader: `0x${string}` | null;
  tradeId: string | null;
  kind: ActivityKind;
  isBuy: boolean | null;
  token: `0x${string}` | null;
  symbol: string | null;
  tokenDecimals: number | null;
  /** USDG spent (buy) or received (sell); StopTriggered: the vault's value; Closed: USDG sent out. */
  usdg: string | null;
  tokens: string | null;
  reason: number | null;
  /** StopTriggered: the owner's floor. */
  floor: string | null;
  /** The leader's trade: USDG notional for a buy, the fraction sold (1e18 = 100%) for a sell. */
  leaderValue: string | null;
  time: number;
  tx: `0x${string}`;
};

const usd = (units: string | bigint) =>
  `$${(Number(units) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const amount = (units: string, decimals: number) =>
  (Number(units) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: 4 });

/** A skip's reason in the copy log's words, or null when the contract gave none we can explain. */
export function skipReasonText(reason: number | null, isBuy: boolean | null): string | null {
  switch (SKIP_REASONS[reason ?? 0]) {
    case "Paused":
      return isBuy ? "vault paused" : "vault paused for all trades";
    case "Stopped":
      return "the stop-loss had stopped this vault";
    case "TokenNotListed":
      return "not an official Stock Token";
    case "MarketClosed":
      return "market closed";
    case "PriceBand":
      return "price was outside your price guard";
    case "Exposure":
      return "stock limit reached";
    case "TooSmall":
      return "copy would be under the minimum trade";
    case "NoBalance":
      return isBuy ? "not enough cash" : "nothing of this stock to sell";
    case "Cooldown":
      return "the trader traded again within the cooldown";
    case "SwapFailed":
      return "the swap failed";
    default:
      return null;
  }
}

export type Described = {
  side: "Buy" | "Sell" | null;
  stock: string | null;
  leaderSize: string | null;
  result: string;
  tone: "copied" | "skipped" | "stop" | "closed";
};

/** What a row says in each column of the activity table. */
export function describe(r: ActivityRow): Described {
  const side = r.isBuy === null ? null : r.isBuy ? "Buy" : "Sell";
  const stock = r.symbol ?? (r.token ? `${r.token.slice(0, 6)}…` : null);
  let leaderSize: string | null = null;
  if (r.leaderValue !== null && r.isBuy !== null) {
    leaderSize = r.isBuy ? usd(r.leaderValue) : `sold ${Math.round(Number(BigInt(r.leaderValue) * 10_000n / 10n ** 18n) / 100)}%`;
  }

  switch (r.kind) {
    case "copied": {
      const spent = r.usdg !== null ? usd(r.usdg) : "";
      const qty = r.tokens !== null && r.tokenDecimals !== null ? amount(r.tokens, r.tokenDecimals) : null;
      const result = r.isBuy ? `Copied: bought ${spent} ${stock ?? ""}`.trim() : `Copied: sold ${qty ?? ""} ${stock ?? ""} for ${spent}`.replace(/\s+/g, " ").trim();
      return { side, stock, leaderSize, result, tone: "copied" };
    }
    case "skipped": {
      const why = skipReasonText(r.reason, r.isBuy);
      return { side, stock, leaderSize, result: why ? `Skipped: ${why}` : "Skipped", tone: "skipped" };
    }
    case "stop":
      return {
        side: null,
        stock: null,
        leaderSize: null,
        result: `Stop-loss triggered: sold everything${r.usdg && r.floor ? ` (value ${usd(r.usdg)}, below your ${usd(r.floor)} floor)` : ""}`,
        tone: "stop",
      };
    case "closed":
      return { side: null, stock: null, leaderSize: null, result: `Closed: sold everything and sent ${usd(r.usdg ?? "0")} to your wallet`, tone: "closed" };
  }
}
