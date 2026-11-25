import type { Position, TraderStats } from "./types";
import { HOUR, MIN_CLOSED_FOR_WIN_RATE, SIM_RULES, duration } from "./stats";

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Plain-language risk notes from a wallet's numbers, most important first. */
export function riskNotes(s: TraderStats, holdings: readonly Position[], totalTrades: number): string[] {
  const notes: string[] = [];
  if (totalTrades === 1) notes.push("One trade so far. A single good trade isn't a track record.");
  else if (s.historyDays < 30 && totalTrades > 0)
    notes.push(
      s.historyDays < 1
        ? "Less than a day of history. Early numbers can be luck."
        : `Only ${Math.floor(s.historyDays)} day${Math.floor(s.historyDays) === 1 ? "" : "s"} of history. Early numbers can be luck.`,
    );
  if (s.concentration !== null && s.concentration >= 0.5 && holdings.length > 0)
    notes.push(`${pct(s.concentration)} of this wallet sits in one stock, ${holdings[0].ticker}.`);
  if (s.maxDrawdown >= 0.2) notes.push(`It fell ${pct(s.maxDrawdown)} from a peak in this period. A copy would have fallen about as far.`);
  if (s.liquidityImpact !== null && s.liquidityImpact >= 0.01)
    notes.push("Trades often move thin pools, so copies may be skipped by your price limit.");
  if (s.trades > 0 && s.copySkipped / s.trades >= 0.2)
    notes.push(
      `${s.copySkipped} of ${s.trades} trades in this period would have been skipped by a vault's checks (${SIM_RULES.weekdayGuardBps / 100}% weekday / ${SIM_RULES.offHoursGuardBps / 100}% weekend price check, $${SIM_RULES.minTradeUsd} minimum copy).`,
    );
  const gap = s.pnlPct - s.copiedPnlPct;
  if (gap >= 0.03) notes.push(`Copies trail this wallet by ${Math.round(gap * 100)} points: part of its result comes from timing a copy a second behind can't match.`);
  if (s.medianHoldSec !== null && s.medianHoldSec < HOUR)
    notes.push(`Holds for ${duration(s.medianHoldSec)} at the median. Copies a second behind pay more of every price move.`);
  if (s.closedPositions > 0 && s.closedPositions < MIN_CLOSED_FOR_WIN_RATE)
    notes.push(`Only ${s.closedPositions} closed position${s.closedPositions === 1 ? "" : "s"} in this period, so there's no win rate yet.`);
  if (notes.length === 0 && totalTrades > 0) notes.push("Nothing in this period's numbers stands out as unusual risk.");
  return notes;
}
