import { parseUnits } from "viem";

/** The follower's rules as typed in the sentences. Strings, so half-typed numbers survive. */
export type RuleForm = {
  copyPct: string;
  maxPerTrade: string;
  bandPct: string;
  maxTokenPct: string;
  stopPct: string; // "0" = no stop-loss
  closed: "skip" | "follow";
};

/** PRD defaults: copy 10% up to $25, band 1%, 40% per stock, stop at −20%, skip when closed. */
export const defaultRules: RuleForm = {
  copyPct: "10",
  maxPerTrade: "25",
  bandPct: "1",
  maxTokenPct: "40",
  stopPct: "20",
  closed: "skip",
};

/** The tighter band used while the market is closed, when the follower chooses to follow anyway. */
export const CLOSED_BAND_BPS = 50;

export type Rules = {
  copyBps: number;
  maxPerTrade: bigint;
  bandBps: number;
  maxTokenBps: number;
  stopFloor: bigint;
  closedMode: number;
  closedBandBps: number;
};

const num = (s: string) => (/^\d*\.?\d*$/.test(s.trim()) && s.trim() !== "" && s.trim() !== "." ? Number(s) : NaN);
const bps = (pct: string) => Math.round(num(pct) * 100);

/** Mirrors RulesLib.validate, in the words the sentences use. Empty = valid. */
export function ruleErrors(f: RuleForm): Partial<Record<keyof RuleForm, string>> {
  const e: Partial<Record<keyof RuleForm, string>> = {};
  const copy = num(f.copyPct);
  if (!(copy > 0 && copy <= 100)) e.copyPct = "Copy between 0.01% and 100% of each trade.";
  const max = num(f.maxPerTrade);
  if (!(max >= 1)) e.maxPerTrade = "The cap per trade is at least $1.";
  const band = num(f.bandPct);
  if (!(band >= 0.01 && band <= 5)) e.bandPct = "The price band is between 0.01% and 5%.";
  const token = num(f.maxTokenPct);
  if (!(token > 0 && token <= 100)) e.maxTokenPct = "The per-stock limit is between 0.01% and 100%.";
  const stop = num(f.stopPct);
  if (!(stop >= 0 && stop <= 90)) e.stopPct = "The stop-loss is between 0% (off) and 90%.";
  return e;
}

/** The on-chain struct. The stop-loss is a floor in USDG, set from the deposit. */
export function toRules(f: RuleForm, deposit: bigint): Rules {
  const bandBps = bps(f.bandPct);
  const stopBps = BigInt(bps(f.stopPct));
  return {
    copyBps: bps(f.copyPct),
    maxPerTrade: parseUnits(f.maxPerTrade.trim(), 6),
    bandBps,
    maxTokenBps: bps(f.maxTokenPct),
    stopFloor: stopBps > 0n ? (deposit * (10_000n - stopBps)) / 10_000n : 0n,
    closedMode: f.closed === "follow" ? 1 : 0,
    closedBandBps: f.closed === "follow" ? Math.min(CLOSED_BAND_BPS, bandBps) : 0,
  };
}
