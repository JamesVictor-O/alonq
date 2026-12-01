import { weekendClosed } from "./engine";

/**
 * Copy activity from contract events, in plain words. The indexer stores the events; these functions say what
 * they mean. Nothing here invents a reason or a number the contracts didn't emit.
 *
 * Sources (contracts/src): AlonqVault Copied / Skipped / StopLossTriggered / FeeCharged / Closed / WithdrawFailed,
 * AlonqExecutor CopyFailed and TradeProcessed (the leader's side), and AlonqReactive TransferIgnored.
 */

/** AlonqTypes.SkipReason, in declaration order. */
export const SKIP_REASONS = [
  "None",
  "Paused",
  "TooSmall",
  "PerTradeCap",
  "StockLimit",
  "NoCash",
  "PriceGuard",
  "StalePrice",
  "SequencerDown",
  "CorporateAction",
  "NotHeld",
  "ExecutionFailed",
  "Stopped",
  "NotListed",
  "BadPrice",
  "SellsOff",
  "LeaderTradeSmall",
  "TokenPaused",
  "ClosingOnly",
  "Halted",
  "MonitorStale",
  "MultiplierChange",
  "DailyLimit",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/**
 * `unsold`: a vault sale with no leader trade behind it (stop-loss, a retry of an owed sell, or a close) that
 * couldn't run; the contracts log it as Skipped with trade ID 0. `kept`: a token a close couldn't send (paused).
 */
export type ActivityKind = "copied" | "skipped" | "failed" | "transfer" | "stop" | "closed" | "unsold" | "kept";
type Hex = `0x${string}`;

/** One row as the indexer serves it. Amounts are integer strings in token units. */
export type ActivityRow = {
  id: string;
  vault: Hex;
  kind: ActivityKind;
  tradeId: string | null;
  leader: Hex | null;
  isBuy: boolean | null;
  token: Hex | null;
  symbol: string | null;
  tokenDecimals: number | null;
  /** Copied: USDG spent or received. Stop: the vault's value. Closed: USDG sent out. */
  usdg: string | null;
  tokens: string | null;
  /** USDG units per whole token, as checked. */
  feedPrice: string | null;
  guardMode: "live" | "held" | null;
  guardBps: number | null;
  deviationBps: number | null;
  latencyBlocks: number | null;
  reason: number | null;
  /** Stop: the owner's floor. */
  floor: string | null;
  fee: string | null;
  /** The leader's trade: USDG notional for a buy, the fraction sold (1e18 = 100%) for a sell. */
  leaderValue: string | null;
  /** Transfers: who the tokens came from or went to, and which way. */
  counterparty: Hex | null;
  received: boolean | null;
  /** The leader's transaction (origin chain). */
  originTx: Hex | null;
  /** The vault's transaction; null for transfers (they never reached a vault). */
  tx: Hex | null;
  time: number;
  /** `unsold` rows are one episode: how many tries (one row, not one per sweep), the last try, and how it ended. */
  attempts?: number | null;
  lastAttemptAt?: number | null;
  resolution?: "sold" | "withdrawn" | "reason_changed" | null;
  resolvedAt?: number | null;
};

const money = (units: string | bigint) => {
  const n = Number(units) / 1e6;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
};
const price = (units: string) => `$${(Number(units) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (units: string, decimals: number) => (Number(units) / 10 ** decimals).toLocaleString("en-US", { maximumFractionDigits: 4 });
const pct = (bps: number) => `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

/** The weekend as the contracts define it (Friday 20:00 to Sunday 20:00, New York): a held price is then Friday's close. */
export const isWeekend = weekendClosed;

/** A skip's reason in the activity list's words, or null when there's none to give. */
/** Context a few reasons need: who the leader is, and the vault's trade-size filter. */
export type ReasonContext = { leaderName?: string; minLeaderTradeUsd?: bigint };

export function skipReasonText(
  r: Pick<ActivityRow, "reason" | "isBuy" | "guardMode" | "guardBps" | "deviationBps" | "time" | "leaderValue">,
  ctx: ReasonContext = {},
): string | null {
  switch (SKIP_REASONS[r.reason ?? 0]) {
    case "PriceGuard": {
      const off = r.deviationBps ? pct(r.deviationBps) : null;
      const limit = r.guardBps ? ` (your limit ${pct(r.guardBps)})` : "";
      if (r.guardMode === "held") {
        const where = isWeekend(r.time) ? "weekend price" : "overnight price";
        const ref = isWeekend(r.time) ? "Friday's close" : "the last real price";
        return off ? `${where} ${off} from ${ref}${limit}` : `${where} too far from ${ref}${limit}`;
      }
      return off ? `price ${off} from the real price${limit}` : `price too far from the real price${limit}`;
    }
    case "Paused":
      return "vault paused";
    case "TooSmall":
      return "your share was under your minimum copy";
    case "PerTradeCap":
      return "your per-trade cap is under your minimum copy";
    case "StockLimit":
      return "stock limit reached";
    case "NoCash":
      return "not enough cash";
    case "StalePrice":
      return "no real price for over 72 hours";
    case "SequencerDown":
      return "the network's sequencer was down, so prices couldn't be trusted";
    case "CorporateAction":
      return "market data paused for a corporate action";
    case "NotHeld":
      return "you don't hold this stock";
    case "ExecutionFailed":
      return "the swap couldn't run";
    case "Stopped":
      return "the stop-loss had stopped this vault";
    case "NotListed":
      return "not an official Stock Token";
    case "BadPrice":
      return "the price feed gave no valid price";
    case "SellsOff":
      return "you don't copy sells";
    case "TokenPaused":
      return "the issuer paused this Stock Token, so it can't be traded";
    case "ClosingOnly":
      return "this stock is closing-only: no new buys";
    case "Halted":
      return "trading in this stock is halted: no new buys";
    case "MonitorStale":
      return "ALONQ's stock-safety check hasn't reported recently, so new buys wait";
    case "DailyLimit":
      return "your vault's daily copy limit was reached (it refills over 24 hours)";
    case "MultiplierChange":
      return "a share split or dividend adjustment is close, so the price can't be trusted yet";
        case "LeaderTradeSmall": {
      const who = ctx.leaderName ?? "The leader";
      const size = r.leaderValue ? money(r.leaderValue) : null;
      const filter = ctx.minLeaderTradeUsd ? money(ctx.minLeaderTradeUsd) : null;
      if (size && filter) return `${who}'s trade was ${size}, under your ${filter} filter`;
      return `${who}'s trade was under your trade-size filter`;
    }
    default:
      return null;
  }
}

export type Described = {
  side: "Buy" | "Sell" | null;
  stock: string | null;
  leaderSize: string | null;
  result: string;
  tone: "copied" | "skipped" | "transfer" | "stop" | "closed";
};

/** What a row says in each column of the activity list. `leaderName` names the leader in transfer rows. */
export function describe(r: ActivityRow, leaderName = "The leader", minLeaderTradeUsd?: bigint): Described {
  const side = r.isBuy === null ? null : r.isBuy ? "Buy" : "Sell";
  const stock = r.symbol ?? (r.token ? `${r.token.slice(0, 6)}…` : null);
  let leaderSize: string | null = null;
  if (r.leaderValue !== null && r.isBuy !== null) {
    leaderSize = r.isBuy ? money(r.leaderValue) : `sold ${Math.round(Number((BigInt(r.leaderValue) * 10_000n) / 10n ** 18n)) / 100}%`;
  }

  switch (r.kind) {
    case "copied": {
      const check = r.guardMode === "held" ? (isWeekend(r.time) ? "weekend price check" : "overnight price check") : "weekday price check";
      const at = r.feedPrice ? ` at ${price(r.feedPrice)}` : "";
      const what = r.isBuy
        ? `bought ${r.usdg ? money(r.usdg) : ""} ${stock ?? ""}`
        : `sold ${r.tokens && r.tokenDecimals !== null ? qty(r.tokens, r.tokenDecimals) : ""} ${stock ?? ""} for ${r.usdg ? money(r.usdg) : ""}`;
      const fee = r.fee && r.fee !== "0" ? ` · fee ${money(r.fee)}` : "";
      return { side, stock, leaderSize, result: `Copied: ${what.replace(/\s+/g, " ").trim()}${at} · ${check}${fee}`, tone: "copied" };
    }
    case "skipped":
    case "failed": {
      const why = r.kind === "failed" ? "the copy couldn't run (execution failed)" : skipReasonText(r, { leaderName, minLeaderTradeUsd });
      return { side, stock, leaderSize, result: why ? `Skipped: ${why}` : "Skipped", tone: "skipped" };
    }
    case "transfer": {
      const verb = r.received ? "received" : "sent";
      return {
        side: null,
        stock,
        leaderSize: r.tokens && r.tokenDecimals !== null ? qty(r.tokens, r.tokenDecimals) : null,
        result: `Not copied: ${leaderName} ${verb} ${stock ?? "a Stock Token"} by transfer, not a trade`,
        tone: "transfer",
      };
    }
    case "stop":
      return {
        side: null,
        stock: null,
        leaderSize: null,
        result: `Stop-loss triggered: sold everything${r.usdg && r.floor ? ` (value ${money(r.usdg)}, below your ${money(r.floor)} floor)` : ""}`,
        tone: "stop",
      };
    case "closed":
      return { side: null, stock: null, leaderSize: null, result: `Closed: sold everything and sent ${money(r.usdg ?? "0")} to your wallet`, tone: "closed" };
    case "unsold": {
      const why = skipReasonText(r, { leaderName, minLeaderTradeUsd });
      const tries = r.attempts && r.attempts > 1 ? ` · tried ${r.attempts} times` : "";
      const ended =
        r.resolution === "sold"
          ? " · sold later"
          : r.resolution === "withdrawn"
            ? " · you withdrew it"
            : r.resolution === "reason_changed"
              ? " · then held up for another reason"
              : "";
      return { side: "Sell", stock, leaderSize: null, result: `Couldn't sell: ${why ?? "the sale couldn't run"}${tries}${ended}`, tone: "skipped" };
    }
    case "kept": {
      const amount = r.tokens && r.tokenDecimals !== null ? `${qty(r.tokens, r.tokenDecimals)} ` : "";
      return {
        side: null,
        stock,
        leaderSize: null,
        result: `Kept in your vault: ${amount}${stock ?? "a Stock Token"} couldn't be sent (the token is paused) · withdraw it once it can move`,
        tone: "closed",
      };
    }
  }
}

/** "1.0s"-style latency from blocks, given the chain's block time. */
export const latency = (blocks: number | null, blockTimeSec: number) => (blocks === null ? null : `${(blocks * blockTimeSec).toFixed(1)}s`);
