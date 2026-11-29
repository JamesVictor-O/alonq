/**
 * Count-ups work from a value's own formatted text ("$1,234.56", "−$3.20", "+12.5%", "2 traders"), so the
 * currency, sign, decimals and grouping are exactly what the page renders. Text without a number is left alone.
 */
export type Countable = { value: number; at: (v: number) => string };

const NUM = /\d[\d,]*(?:\.\d+)?/;

export function parseCount(text: string): Countable | null {
  const m = NUM.exec(text);
  if (!m) return null;
  const raw = m[0];
  const value = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  const decimals = raw.includes(".") ? raw.split(".")[1].length : 0;
  const grouped = raw.includes(",");
  const before = text.slice(0, m.index);
  const after = text.slice(m.index + raw.length);
  const fmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
  return { value, at: (v) => `${before}${fmt.format(Math.min(Math.max(v, 0), value))}${after}` };
}
