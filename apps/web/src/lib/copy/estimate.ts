/**
 * "With $20, about 6 of Solid Ermine's 14 trades last month would have been copied": the leader's last 30 days
 * replayed through a vault with these rules and this deposit, using the contract maths (engine.ts). Buys are
 * sized like AlonqVault._buySize against the vault's cash and per-stock room as it fills up; sells copy the
 * same share of what the vault would hold, with the dust rule. Prices are the leader's own fills, and the price
 * check isn't modelled (it depends on the pool at the moment), so it's "about".
 */
import { buySize, sellAmount, WAD, type BuySkip } from "./engine";

export type PastTrade = { time: number; ticker: string; side: "buy" | "sell"; qty: number; usd: number };

export type EstimateRules = {
  copyBps: number;
  maxPerTradeUsd: bigint;
  maxPerStockBps: number;
  minTradeUsd: bigint;
  minLeaderTradeUsd: bigint;
  followSells: boolean;
};

export type SkipWhy = BuySkip | "NotHeld" | "SellsOff";

export type Estimate = {
  total: number;
  copied: number;
  skipped: Partial<Record<SkipWhy, number>>;
  /** The most common reason a trade wouldn't copy, or null when everything would. */
  mainReason: SkipWhy | null;
};

const units = (usd: number) => BigInt(Math.max(0, Math.round(usd * 1e6)));
const E18 = 10n ** 18n;

export function estimateCopies(trades: readonly PastTrade[], rules: EstimateRules, deposit: bigint): Estimate {
  const sorted = [...trades].sort((a, b) => a.time - b.time);
  let cash = deposit;
  const held = new Map<string, { qty: bigint; price: bigint }>(); // the vault's position, 18-decimal shares
  const leaderHeld = new Map<string, number>();
  const skipped: Partial<Record<SkipWhy, number>> = {};
  let copied = 0;
  const skip = (why: SkipWhy) => (skipped[why] = (skipped[why] ?? 0) + 1);

  for (const t of sorted) {
    if (!(t.qty > 0) || !(t.usd > 0)) continue;
    const price = units(t.usd / t.qty); // USDG units per whole share
    const before = leaderHeld.get(t.ticker) ?? 0;
    leaderHeld.set(t.ticker, t.side === "buy" ? before + t.qty : Math.max(0, before - t.qty));
    const pos = held.get(t.ticker);
    if (pos) pos.price = price;

    if (t.side === "buy") {
      let value = cash;
      for (const p of held.values()) value += (p.qty * p.price) / E18;
      const inStock = pos ? (pos.qty * pos.price) / E18 : 0n;
      const s = buySize(rules, units(t.usd), { value, inStock, cash });
      if (s.skip) {
        skip(s.skip);
        continue;
      }
      cash -= s.size;
      const qty = (s.size * E18) / price;
      held.set(t.ticker, { qty: (pos?.qty ?? 0n) + qty, price });
      copied++;
    } else {
      if (!rules.followSells) {
        skip("SellsOff");
        continue;
      }
      // Positions the leader opened before the window: treat a sale as a full exit.
      const fraction = before > 0 ? BigInt(Math.round(Math.min(1, t.qty / before) * 1e18)) : WAD;
      const s = sellAmount(pos?.qty ?? 0n, fraction, price, 18, rules.minTradeUsd);
      if (s.skip) {
        skip(s.skip);
        continue;
      }
      cash += (s.amount * price) / E18;
      pos!.qty -= s.amount;
      if (pos!.qty === 0n) held.delete(t.ticker);
      copied++;
    }
  }

  const total = copied + Object.values(skipped).reduce((a, b) => a + (b ?? 0), 0);
  const mainReason = (Object.entries(skipped) as [SkipWhy, number][]).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { total, copied, skipped, mainReason };
}

const money = (u: bigint) => {
  const n = Number(u) / 1e6;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
};

/** Why the rest wouldn't copy, as the end of the sentence. */
export function reasonPhrase(why: SkipWhy, rules: EstimateRules): string {
  switch (why) {
    case "TooSmall":
      return `under your ${money(rules.minTradeUsd)} minimum`;
    case "LeaderTradeSmall":
      return `under your ${money(rules.minLeaderTradeUsd)} trade-size filter`;
    case "PerTradeCap":
      return "limited by a per-trade cap under your minimum";
    case "StockLimit":
      return "over your per-stock limit";
    case "NoCash":
      return "beyond the vault's cash";
    case "NotHeld":
      return "sells of stocks the vault wouldn't hold";
    case "SellsOff":
      return "sells, which you don't copy";
  }
}

/** The estimate as one sentence. Null when there's nothing to estimate from. */
export function estimateSentence(e: Estimate, leaderName: string, deposit: bigint, rules: EstimateRules): string | null {
  if (e.total === 0) return null;
  const head = `With ${money(deposit)}, about ${e.copied} of ${leaderName}'s ${e.total} trade${e.total === 1 ? "" : "s"} last month would have been copied.`;
  if (e.copied === e.total || !e.mainReason) return head;
  return `${head} The rest would be ${reasonPhrase(e.mainReason, rules)}.`;
}

/**
 * When fewer than half would copy, one plain suggestion (never a block): more money if cash or the per-stock
 * limit is what holds it back, a lower minimum if size is. Searched with the same replay.
 */
export function suggestion(trades: readonly PastTrade[], rules: EstimateRules, deposit: bigint): string | null {
  const e = estimateCopies(trades, rules, deposit);
  if (e.total === 0 || e.copied * 2 >= e.total) return null;
  const most = (x: Estimate) => x.copied * 2 >= x.total;

  if (e.mainReason === "NoCash" || e.mainReason === "StockLimit") {
    for (let extra = 10_000_000n; extra <= 1_000_000_000n; extra += 10_000_000n) {
      if (most(estimateCopies(trades, rules, deposit + extra))) return `Add ${money(extra)} more to copy most of their trades.`;
    }
  }
  if (e.mainReason === "TooSmall" || e.mainReason === "NoCash" || e.mainReason === "StockLimit") {
    for (let min = rules.minTradeUsd - 1_000_000n; min >= 1_000_000n; min -= 1_000_000n) {
      if (most(estimateCopies(trades, { ...rules, minTradeUsd: min }, deposit))) return `Lower the minimum to ${money(min)} to copy most of their trades.`;
    }
    for (let extra = 10_000_000n; extra <= 1_000_000_000n; extra += 10_000_000n) {
      if (most(estimateCopies(trades, rules, deposit + extra))) return `Add ${money(extra)} more to copy most of their trades.`;
    }
  }
  if (e.mainReason === "LeaderTradeSmall" && rules.minLeaderTradeUsd > 0n) {
    return "Lower or turn off the leader trade-size filter to copy more of their trades.";
  }
  return null;
}
