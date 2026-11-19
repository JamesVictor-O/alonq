import { fmtUsd } from "@/lib/format";
import type { Rules } from "./start/rules-form";

/** A vault's rules as the sentences the follower agreed to. */
export function rulesText(r: Rules): string[] {
  return [
    `Copy ${r.copyBps / 100}% of each trade, up to ${fmtUsd(r.maxPerTrade)}.`,
    `Skip if the price is more than ${r.bandBps / 100}% from the stock's real price.`,
    `At most ${r.maxTokenBps / 100}% of the vault in one stock.`,
    r.stopFloor > 0n ? `Sell everything and stop below ${fmtUsd(r.stopFloor)}.` : "No stop-loss.",
    r.closedMode === 1 ? `Market closed: copy with a ${r.closedBandBps / 100}% band.` : "Market closed: skip.",
  ];
}
