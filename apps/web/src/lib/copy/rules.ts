/**
 * Copy rules: what the follower types, what the vault stores, and the sentences in between. Pure, so the
 * panel, the vault page and the tests share one source of truth.
 *
 * The vault's `Rules` struct (contracts/src/libraries/AlonqTypes.sol) holds amounts in USDG units (6
 * decimals) and ratios in basis points. `RulesLib.validate` rejects: copyBps 0 or > 100%, maxPerTrade 0,
 * bandBps 0 or > 5%, maxTokenBps 0 or > 100%, closedMode > 1, closedBandBps > bandBps, and closedMode 1
 * with closedBandBps 0. The form validation below is stricter, never looser.
 */

export const USDG_DECIMALS = 6;
const UNIT = 10n ** BigInt(USDG_DECIMALS);
const BPS = 10_000;
/** RulesLib.MAX_BAND_BPS. */
export const MAX_GUARD_PCT = 5;
/** The tighter band a vault uses while the market is closed, if the follower copies then. */
export const CLOSED_BAND_BPS = 50;

/** The on-chain struct, as viem encodes and decodes it. */
export type Rules = {
  copyBps: number;
  maxPerTrade: bigint;
  bandBps: number;
  maxTokenBps: number;
  stopFloor: bigint;
  closedMode: number;
  closedBandBps: number;
};

/** The rules as typed into the sentences. Strings, so half-typed numbers survive. */
export type RuleForm = {
  copyPct: string;
  maxPerTrade: string;
  guardPct: string;
  stockPct: string;
  /** Stop-loss floor in dollars; "0" turns it off. */
  stopUsd: string;
  skipClosed: boolean;
};

export type PresetKey = "careful" | "balanced";
export type Preset = PresetKey | "custom";

type PresetValues = { copyPct: number; maxPerTrade: number; guardPct: number; stockPct: number; stopShare: number };

export const PRESETS: Record<PresetKey, PresetValues> = {
  careful: { copyPct: 5, maxPerTrade: 10, guardPct: 0.5, stockPct: 25, stopShare: 0.85 },
  balanced: { copyPct: 10, maxPerTrade: 25, guardPct: 1, stockPct: 40, stopShare: 0.8 },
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
export function presetForm(key: PresetKey, deposit: bigint, skipClosed = true): RuleForm {
  const p = PRESETS[key];
  return {
    copyPct: String(p.copyPct),
    maxPerTrade: String(p.maxPerTrade),
    guardPct: String(p.guardPct),
    stockPct: String(p.stockPct),
    stopUsd: unitsToInput(stopFor(deposit, p.stopShare)),
    skipClosed,
  };
}

/** The stop-loss floor for a share of the deposit (0.8 = stop below 80% of what went in). */
export function stopFor(deposit: bigint, share: number): bigint {
  return cents((deposit * BigInt(Math.round(share * BPS))) / BigInt(BPS));
}

/** Which preset the form matches exactly, or "custom" once any field differs. */
export function presetOf(f: RuleForm, deposit: bigint): Preset {
  for (const key of Object.keys(PRESETS) as PresetKey[]) {
    const p = presetForm(key, deposit, f.skipClosed);
    const same =
      num(f.copyPct) === num(p.copyPct) &&
      parseUsd(f.maxPerTrade) === parseUsd(p.maxPerTrade) &&
      num(f.guardPct) === num(p.guardPct) &&
      num(f.stockPct) === num(p.stockPct) &&
      parseUsd(f.stopUsd) === parseUsd(p.stopUsd);
    if (same) return key;
  }
  return "custom";
}

// ---------------------------------------------------------------------------------------- validation

export type RuleErrors = Partial<Record<Exclude<keyof RuleForm, "skipClosed">, string>>;

const fmt = (units: bigint) => `$${unitsToInput(units)}`;

/**
 * Errors next to each field, in the sentences' words. Mirrors RulesLib.validate, plus: the per-trade cap and
 * the deposit reach the vault's minimum trade, and the stop-loss sits below the deposit.
 */
export function ruleErrors(f: RuleForm, deposit: bigint, minTrade: bigint): RuleErrors {
  const e: RuleErrors = {};
  const copy = pctToBps(f.copyPct);
  if (!(copy >= 1 && copy <= BPS)) e.copyPct = "Copy between 0.01% and 100% of each trade.";

  const cap = parseUsd(f.maxPerTrade);
  if (cap === null || cap === 0n) e.maxPerTrade = "Enter a dollar amount per trade.";
  else if (cap < minTrade) e.maxPerTrade = `The vault's smallest trade is ${fmt(minTrade)}, so the cap must be at least that.`;

  const guard = pctToBps(f.guardPct);
  if (!(guard >= 1 && guard <= MAX_GUARD_PCT * 100)) e.guardPct = `Use a price guard between 0.01% and ${MAX_GUARD_PCT}%.`;

  const stock = pctToBps(f.stockPct);
  if (!(stock >= 1 && stock <= BPS)) e.stockPct = "Use a per-stock limit between 0.01% and 100%.";

  const stop = parseUsd(f.stopUsd);
  if (stop === null) e.stopUsd = "Enter a dollar amount, or 0 for no stop-loss.";
  else if (deposit > 0n && stop >= deposit) e.stopUsd = `The stop-loss must be below the ${fmt(deposit)} you're putting in.`;
  return e;
}

export type AmountCheck = { units: bigint | null; error: string | null };

/** The vault amount: more than 0, no more than the wallet holds, and at least the vault's minimum trade. */
export function checkAmount(s: string, balance: bigint | undefined, minTrade: bigint): AmountCheck {
  if (s.trim() === "") return { units: null, error: "Enter an amount." };
  const units = parseUsd(s);
  if (units === null) return { units: null, error: "Use a dollar amount with at most 6 decimals." };
  if (units === 0n) return { units, error: "Enter more than $0." };
  if (units < minTrade) return { units, error: `The smallest vault is ${fmt(minTrade)}, the vault's minimum trade.` };
  if (balance !== undefined && units > balance) return { units, error: `That's more than the ${fmt(balance)} USDG in your wallet.` };
  return { units, error: null };
}

// ------------------------------------------------------------------------------------------- mapping

/** The struct the vault stores. Call only with a form that has no ruleErrors. */
export function toRules(f: RuleForm): Rules {
  const bandBps = pctToBps(f.guardPct);
  return {
    copyBps: pctToBps(f.copyPct),
    maxPerTrade: parseUsd(f.maxPerTrade) ?? 0n,
    bandBps,
    maxTokenBps: pctToBps(f.stockPct),
    stopFloor: parseUsd(f.stopUsd) ?? 0n,
    closedMode: f.skipClosed ? 0 : 1,
    closedBandBps: f.skipClosed ? 0 : Math.min(CLOSED_BAND_BPS, bandBps),
  };
}

/** A vault's stored rules back into the form, for editing. */
export function fromRules(r: Rules): RuleForm {
  return {
    copyPct: bpsToPct(r.copyBps),
    maxPerTrade: unitsToInput(r.maxPerTrade),
    guardPct: bpsToPct(r.bandBps),
    stockPct: bpsToPct(r.maxTokenBps),
    stopUsd: unitsToInput(r.stopFloor),
    skipClosed: r.closedMode === 0,
  };
}

/** Whether two rule sets would store the same thing (no transaction needed). */
export const sameRules = (a: Rules, b: Rules) =>
  a.copyBps === b.copyBps &&
  a.maxPerTrade === b.maxPerTrade &&
  a.bandBps === b.bandBps &&
  a.maxTokenBps === b.maxTokenBps &&
  a.stopFloor === b.stopFloor &&
  a.closedMode === b.closedMode &&
  a.closedBandBps === b.closedBandBps;

// ------------------------------------------------------------------------------------------ examples

/**
 * What the vault would spend copying a buy of `leaderUsd` dollars: the copy share, capped per trade and by
 * the vault's cash, or nothing when it falls under the minimum trade (as AlonqVault._buySize).
 */
export function copySize(r: Pick<Rules, "copyBps" | "maxPerTrade">, leaderUsd: number, cash: bigint, minTrade: bigint) {
  const leader = BigInt(Math.max(0, Math.round(leaderUsd * 1e6)));
  let target = (leader * BigInt(r.copyBps)) / BigInt(BPS);
  const capped = target > r.maxPerTrade;
  if (capped) target = r.maxPerTrade;
  if (target > cash) target = cash;
  return { units: target, capped, tooSmall: target < minTrade };
}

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

/** "If Solid Ermine buys $384 of COIN, you buy $25." from the trader's median trade. */
export function tradeExample(f: RuleForm, leaderName: string, medianTradeUsd: number | null, ticker: string | null, deposit: bigint, minTrade: bigint): string | null {
  if (medianTradeUsd === null) return null;
  const copyBps = pctToBps(f.copyPct);
  const cap = parseUsd(f.maxPerTrade);
  if (!(copyBps >= 1) || cap === null) return null;
  const s = copySize({ copyBps, maxPerTrade: cap }, medianTradeUsd, deposit, minTrade);
  const what = ticker ? ` of ${ticker}` : "";
  const head = `If ${leaderName} buys ${dollars(medianTradeUsd)}${what}`;
  if (s.tooSmall) return `${head}, your share is under the ${money(minTrade)} minimum, so that trade is skipped.`;
  return `${head}, you buy ${money(s.units)}${s.capped ? " (your cap)" : ""}.`;
}

// ----------------------------------------------------------------------------------------- sentences

/** A vault's rules read back as the sentences the follower agreed to. */
export function ruleSentences(r: Rules): string[] {
  return [
    `Copy ${bpsToPct(r.copyBps)}% of each trade, up to ${money(r.maxPerTrade)} per trade.`,
    `Skip if the price is more than ${bpsToPct(r.bandBps)}% from the stock's real price.`,
    `At most ${bpsToPct(r.maxTokenBps)}% of the vault in one stock.`,
    r.stopFloor > 0n ? `Sell everything and stop if the vault falls below ${money(r.stopFloor)}.` : "No stop-loss.",
    r.closedMode === 0
      ? "Skip trades while the stock market is closed."
      : `Copy while the stock market is closed, with a tighter ${bpsToPct(r.closedBandBps)}% price guard.`,
  ];
}

/** Behaviour every vault has; not settings, so shown as plain text rather than inputs. */
export const FIXED_BEHAVIOUR = [
  "When the trader sells, your vault sells the same share of its position.",
  "Only trades made after your vault is created are copied, not the trader's existing holdings.",
] as const;
