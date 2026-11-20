import { duration } from "./stats";

const MINUS = "−";

/** "+4.2%" / "−3.1%" / "0.0%": always signed, so colour is never the only cue. */
export function signedPct(x: number, digits = 1): string {
  const v = Math.abs(x * 100).toFixed(digits);
  if (Number(v) === 0) return `${(0).toFixed(digits)}%`;
  return `${x > 0 ? "+" : MINUS}${v}%`;
}

export const plainPct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;

const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const usd = (x: number) => usdFmt.format(x);
export const usdPrice = (x: number) => usdCents.format(x);
export const signedUsd = (x: number) => (Math.abs(x) < 0.5 ? usdFmt.format(0) : `${x > 0 ? "+" : MINUS}${usdFmt.format(Math.abs(x))}`);
export const count = (x: number) => (x < 10_000 ? Math.round(x).toLocaleString("en-US") : compact.format(x));
export const qty = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: x < 1 ? 4 : 2 });

export const hold = (sec: number | null) => (sec === null ? "—" : duration(sec));

/** forest for gains, persimmon for losses (with the sign carrying the meaning too). */
/** Rounds like signedPct(x, 1): anything shown as 0.0% stays neutral. */
export const tone = (x: number) => (x >= 0.0005 ? "text-forest" : x <= -0.0005 ? "text-persimmon-ink" : "text-muted");

const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dateTimeFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
export const date = (t: number) => dateFmt.format(new Date(t * 1000));
export const dateTime = (t: number) => `${dateTimeFmt.format(new Date(t * 1000))} UTC`;
