import { buySize } from "./engine";

/**
 * Copy rules: what the follower types, what the vault stores, and the sentences in between. Pure, so the
 * panel, the vault page and the tests share one source of truth.
 *
 * The vault's `Rules` struct (contracts/src/libraries/AlonqTypes.sol) holds amounts in USDG units (6
 * decimals) and ratios in basis points. `RulesLib.validate` rejects: copyBps or maxPerStockBps 0 or > 100%,
 * either guard 0 or > 5%, minTradeUsd 0 and maxPerTradeUsd 0. The form validation is stricter, never looser.
 */

export const USDG_DECIMALS = 6;
const UNIT = 10n ** BigInt(USDG_DECIMALS);
const BPS = 10_000;
/** RulesLib.MAX_GUARD_BPS: no price guard may be wider than 5%. */
export const MAX_GUARD_PCT = 5;
/** The default smallest copy. */
export const DEFAULT_MIN_TRADE = "5";

/** The on-chain struct, as viem encodes and decodes it. */
export type Rules = {
  copyBps: number;
  maxPerStockBps: number;
  weekdayGuardBps: number;
  offHoursGuardBps: number;
  followSells: boolean;
  maxPerTradeUsd: bigint;
  stopLossFloorUsd: bigint;
  minTradeUsd: bigint;
  minLeaderTradeUsd: bigint;
};

/** The rules as typed into the sentences. Strings, so half-typed numbers survive. */
export type RuleForm = {
  copyPct: string;
  maxPerTrade: string;
  weekdayGuardPct: string;
  offHoursGuardPct: string;
  stockPct: string;
  /** Stop-loss floor in dollars; "0" turns it off. */
  stopUsd: string;
  minTradeUsd: string;
  /** Only copy leader buys of at least this many dollars; "0" = off. Changing it makes the preset Custom. */
  minLeaderTradeUsd: string;
  /** Not a control (always on in the app); kept so editing a vault never changes it. */
  followSells: boolean;
};

export type PresetKey = "careful" | "balanced";
export type Preset = PresetKey | "custom";

type PresetValues = {
  copyPct: number;
  maxPerTrade: number;
  weekdayGuardPct: number;
  offHoursGuardPct: number;
  stockPct: number;
  stopShare: number;
};

export const PRESETS: Record<PresetKey, PresetValues> = {
  careful: { copyPct: 5, maxPerTrade: 10, weekdayGuardPct: 0.5, offHoursGuardPct: 1.5, stockPct: 25, stopShare: 0.85 },
  balanced: { copyPct: 10, maxPerTrade: 25, weekdayGuardPct: 1, offHoursGuardPct: 2, stockPct: 40, stopShare: 0.8 },
};

export const PRESET_LABELS: Record<Preset, string> = { careful: "Careful", balanced: "Balanced", custom: "Custom" };

// ------------------------------------------------------------------------------------------ numbers

/** A plain decimal ("12", "12.5", "0.25"), or NaN. No signs, exponents or separators. */
export function num(s: string): number {
  const t = s.trim();
  return /^\d+(\.\d+)?$|^\d+\.$|^\.\d+$/.test(t) ? Number(t) : NaN;
}

/** Dollars typed by a person to USDG units, or null if it isn't a valid amount (at most 6 decimals). */
export function parseUsd(s: string): bigint | null {
  const t = s.trim();
  if (!/^\d+(\.\d{0,6})?$|^\.\d{1,6}$/.test(t)) return null;
  const [whole = "0", frac = ""] = t.split(".");
  return BigInt(whole || "0") * UNIT + BigInt((frac + "000000").slice(0, USDG_DECIMALS));
}

/** USDG units to the shortest plain decimal: 25_000_000n → "25", 12_500_000n → "12.5". */
export function unitsToInput(units: bigint): string {
  const whole = units / UNIT;
  const frac = (units % UNIT).toString().padStart(USDG_DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** Percent typed by a person to basis points, or NaN if it needs more precision than 0.01%. */
export function pctToBps(s: string): number {
  const n = num(s);
  if (!Number.isFinite(n)) return NaN;
  const bps = Math.round(n * 100);
  return Math.abs(bps - n * 100) < 1e-6 ? bps : NaN;
}

const bpsToPct = (bps: number) => String(bps / 100);

/** Rounds a dollar amount down to whole cents, for floors computed from the deposit. */
const cents = (units: bigint) => (units / 10_000n) * 10_000n;

// ------------------------------------------------------------------------------------------ presets

/** The form a preset fills in, with the stop-loss as a share of this deposit. */
export function presetForm(key: PresetKey, deposit: bigint, keep?: Pick<RuleForm, "minTradeUsd" | "followSells">): RuleForm {
  const p = PRESETS[key];
  return {
    copyPct: String(p.copyPct),
    maxPerTrade: String(p.maxPerTrade),
    weekdayGuardPct: String(p.weekdayGuardPct),
    offHoursGuardPct: String(p.offHoursGuardPct),
    stockPct: String(p.stockPct),
    stopUsd: unitsToInput(stopFor(deposit, p.stopShare)),
    minTradeUsd: keep?.minTradeUsd ?? DEFAULT_MIN_TRADE,
    minLeaderTradeUsd: "0",
    followSells: keep?.followSells ?? true,
  };
}

/** The stop-loss floor for a share of the deposit (0.8 = stop below 80% of what went in). */
export function stopFor(deposit: bigint, share: number): bigint {
  return cents((deposit * BigInt(Math.round(share * BPS))) / BigInt(BPS));
}

/** Which preset the form matches exactly, or "custom" once any preset field differs. */
export function presetOf(f: RuleForm, deposit: bigint): Preset {
  for (const key of Object.keys(PRESETS) as PresetKey[]) {
    const p = presetForm(key, deposit);
    const same =
      num(f.copyPct) === num(p.copyPct) &&
      parseUsd(f.maxPerTrade) === parseUsd(p.maxPerTrade) &&
      num(f.weekdayGuardPct) === num(p.weekdayGuardPct) &&
      num(f.offHoursGuardPct) === num(p.offHoursGuardPct) &&
      num(f.stockPct) === num(p.stockPct) &&
      parseUsd(f.stopUsd) === parseUsd(p.stopUsd) &&
      (parseUsd(f.minLeaderTradeUsd) ?? 0n) === 0n;
    if (same) return key;
  }
  return "custom";
}

// ---------------------------------------------------------------------------------------- validation

export type RuleErrors = Partial<Record<Exclude<keyof RuleForm, "followSells">, string>>;

const fmt = (units: bigint) => `$${unitsToInput(units)}`;

const guardError = (pct: string) => {
  const bps = pctToBps(pct);
  return bps >= 1 && bps <= MAX_GUARD_PCT * 100 ? undefined : `Use a price check between 0.01% and ${MAX_GUARD_PCT}%.`;
};

/** Errors next to each field, in the sentences' words. Mirrors RulesLib.validate, and stricter where it helps. */
export function ruleErrors(f: RuleForm, deposit: bigint): RuleErrors {
  const e: RuleErrors = {};
  const copy = pctToBps(f.copyPct);
  if (!(copy >= 1 && copy <= BPS)) e.copyPct = "Copy between 0.01% and 100% of each trade.";

  const min = parseUsd(f.minTradeUsd);
  if (min === null || min === 0n) e.minTradeUsd = "Enter the smallest copy in dollars, more than $0.";

  const cap = parseUsd(f.maxPerTrade);
  if (cap === null || cap === 0n) e.maxPerTrade = "Enter a dollar amount per trade.";
  else if (min && cap < min) e.maxPerTrade = `The cap must be at least your ${fmt(min)} minimum, or nothing would copy.`;

  e.weekdayGuardPct = guardError(f.weekdayGuardPct);
  e.offHoursGuardPct = guardError(f.offHoursGuardPct);

  const stock = pctToBps(f.stockPct);
  if (!(stock >= 1 && stock <= BPS)) e.stockPct = "Use a per-stock limit between 0.01% and 100%.";

  const stop = parseUsd(f.stopUsd);
  if (parseUsd(f.minLeaderTradeUsd) === null) e.minLeaderTradeUsd = "Enter a dollar amount, or 0 to copy every trade.";

  if (stop === null) e.stopUsd = "Enter a dollar amount, or 0 for no stop-loss.";
  else if (deposit > 0n && stop >= deposit) e.stopUsd = `The stop-loss must be below the ${fmt(deposit)} you're putting in.`;
  for (const k of Object.keys(e) as (keyof RuleErrors)[]) if (e[k] === undefined) delete e[k];
  return e;
}

export type AmountCheck = { units: bigint | null; error: string | null };

/** The vault amount: more than 0, no more than the wallet holds, and at least the smallest copy. */
export function checkAmount(s: string, balance: bigint | undefined, minTrade: bigint): AmountCheck {
  if (s.trim() === "") return { units: null, error: "Enter an amount." };
  const units = parseUsd(s);
  if (units === null) return { units: null, error: "Use a dollar amount with at most 6 decimals." };
  if (units === 0n) return { units, error: "Enter more than $0." };
  if (units < minTrade) return { units, error: `The smallest vault is ${fmt(minTrade)}, the smallest copy it can make.` };
  if (balance !== undefined && units > balance) return { units, error: `That's more than the ${fmt(balance)} USDG in your wallet.` };
  return { units, error: null };
}

// ------------------------------------------------------------------------------------------- mapping

/** The struct the vault stores. Call only with a form that has no ruleErrors. */
export function toRules(f: RuleForm): Rules {
  return {
    copyBps: pctToBps(f.copyPct),
    maxPerStockBps: pctToBps(f.stockPct),
    weekdayGuardBps: pctToBps(f.weekdayGuardPct),
    offHoursGuardBps: pctToBps(f.offHoursGuardPct),
    followSells: f.followSells,
    maxPerTradeUsd: parseUsd(f.maxPerTrade) ?? 0n,
    stopLossFloorUsd: parseUsd(f.stopUsd) ?? 0n,
    minTradeUsd: parseUsd(f.minTradeUsd) ?? 0n,
    minLeaderTradeUsd: parseUsd(f.minLeaderTradeUsd) ?? 0n,
  };
}

/** A vault's stored rules back into the form, for editing. */
export function fromRules(r: Rules): RuleForm {
  return {
    copyPct: bpsToPct(r.copyBps),
    maxPerTrade: unitsToInput(r.maxPerTradeUsd),
    weekdayGuardPct: bpsToPct(r.weekdayGuardBps),
    offHoursGuardPct: bpsToPct(r.offHoursGuardBps),
    stockPct: bpsToPct(r.maxPerStockBps),
    stopUsd: unitsToInput(r.stopLossFloorUsd),
    minTradeUsd: unitsToInput(r.minTradeUsd),
    minLeaderTradeUsd: unitsToInput(r.minLeaderTradeUsd),
    followSells: r.followSells,
  };
}

/** Whether two rule sets would store the same thing (no transaction needed). */
export const sameRules = (a: Rules, b: Rules) =>
  a.copyBps === b.copyBps &&
  a.maxPerStockBps === b.maxPerStockBps &&
  a.weekdayGuardBps === b.weekdayGuardBps &&
  a.offHoursGuardBps === b.offHoursGuardBps &&
  a.followSells === b.followSells &&
  a.maxPerTradeUsd === b.maxPerTradeUsd &&
  a.stopLossFloorUsd === b.stopLossFloorUsd &&
  a.minTradeUsd === b.minTradeUsd &&
  a.minLeaderTradeUsd === b.minLeaderTradeUsd;

// ------------------------------------------------------------------------------------------ examples

/** Median of the trader's trade sizes in dollars, or null with no trades. */
export function medianUsd(sizes: readonly number[]): number | null {
  const v = sizes.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const dollars = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`;
const money = (units: bigint) => {
  const n = Number(units) / 1e6;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
};

/**
 * "If Solid Ermine buys $384 of COIN, you buy $25." from the trader's median trade, sized exactly as the vault
 * does it (lib/copy/engine.ts), against a fresh vault holding only this deposit.
 */
export function tradeExample(f: RuleForm, leaderName: string, medianTradeUsd: number | null, ticker: string | null, deposit: bigint): string | null {
  if (medianTradeUsd === null || deposit === 0n) return null;
  const copyBps = pctToBps(f.copyPct);
  const cap = parseUsd(f.maxPerTrade);
  const min = parseUsd(f.minTradeUsd);
  const stock = pctToBps(f.stockPct);
  if (!(copyBps >= 1) || cap === null || min === null || !(stock >= 1)) return null;
  const leaderUsd = BigInt(Math.max(0, Math.round(medianTradeUsd * 1e6)));
  const filter = parseUsd(f.minLeaderTradeUsd) ?? 0n;
  const s = buySize({ copyBps, maxPerTradeUsd: cap, maxPerStockBps: stock, minTradeUsd: min, minLeaderTradeUsd: filter }, leaderUsd, {
    value: deposit,
    inStock: 0n,
    cash: deposit,
  });
  const what = ticker ? ` of ${ticker}` : "";
  const head = `If ${leaderName} buys ${dollars(medianTradeUsd)}${what}`;
  if (s.skip === "LeaderTradeSmall") return `${head}, that's under your ${money(filter)} filter, so that trade is skipped.`;
  if (s.skip === "TooSmall") return `${head}, your share is under your ${money(min)} minimum, so that trade is skipped.`;
  if (s.skip) return `${head}, your limits leave less than your ${money(min)} minimum, so that trade is skipped.`;
  const capped = s.size === cap && (leaderUsd * BigInt(copyBps)) / 10_000n > cap;
  return `${head}, you buy ${money(s.size)}${capped ? " (your cap)" : ""}.`;
}

// ----------------------------------------------------------------------------------------- sentences

/** A vault's rules read back as the sentences the follower agreed to. */
export function ruleSentences(r: Rules): string[] {
  return [
    `Copy ${bpsToPct(r.copyBps)}% of each trade, up to ${money(r.maxPerTradeUsd)} per trade.`,
    `On weekdays, skip if the price is more than ${bpsToPct(r.weekdayGuardBps)}% from the stock's real price.`,
    `On weekends and overnight, compare to the last real price and skip beyond ${bpsToPct(r.offHoursGuardBps)}%.`,
    `At most ${bpsToPct(r.maxPerStockBps)}% of the vault in one stock.`,
    `Skip copies smaller than ${money(r.minTradeUsd)}.`,
    ...(r.minLeaderTradeUsd > 0n ? [`Only copy trades where the leader spends at least ${money(r.minLeaderTradeUsd)}.`] : []),
    r.stopLossFloorUsd > 0n ? `Sell everything and stop if the vault falls below ${money(r.stopLossFloorUsd)}.` : "No stop-loss.",
    r.followSells ? "When the leader sells, sell the same share of your position." : "The leader's sells aren't copied.",
  ];
}

/** Behaviour every vault has; not settings, so shown as plain text rather than inputs. */
export const FIXED_BEHAVIOUR = [
  "When the leader sells, sell the same share of your position.",
  "Only trades made after your vault is created are copied, not the leader's existing holdings.",
] as const;
