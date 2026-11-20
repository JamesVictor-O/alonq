"use client";

import { useId, useState } from "react";
import { twMerge } from "tailwind-merge";

/**
 * Drag the pool's price away from NVDA's real share price and watch a vault's buy go through or get skipped.
 * Mirrors the vault: a buy's minimum output is set from the Chainlink price plus the band, so only a pool
 * priced above the band fails; a sell's from the price minus the band, so only a pool priced below fails.
 */

const REAL = 220;
const RANGE = 4; // ± percent on the scale
const BANDS = [0.5, 1, 2];

const usd = (x: number) => `$${x.toFixed(2)}`;

export function PriceBand() {
  const [diff, setDiff] = useState(1.6);
  const [band, setBand] = useState(1);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const id = useId();

  const pool = REAL * (1 + diff / 100);
  const ok = side === "buy" ? diff <= band : diff >= -band;
  const pos = (p: number) => `${((p + RANGE) / (2 * RANGE)) * 100}%`;
  // The safe zone: buys may pay up to +band (anything cheaper is fine); sells accept down to −band.
  const zone = side === "buy" ? { from: -RANGE, to: band } : { from: -band, to: RANGE };

  const verdict = ok
    ? side === "buy"
      ? diff < 0
        ? `Copied. The pool is ${Math.abs(diff).toFixed(1)}% cheaper than the real price, even better.`
        : `Copied. The pool is within your ${band}% band.`
      : diff > 0
        ? `Copied. The pool pays ${diff.toFixed(1)}% more than the real price, even better.`
        : `Copied. The pool is within your ${band}% band.`
    : side === "buy"
      ? `Skipped. The pool is ${diff.toFixed(1)}% above NVDA's real price, and your limit is ${band}%.`
      : `Skipped. The pool is ${Math.abs(diff).toFixed(1)}% below NVDA's real price, and your limit is ${band}%.`;

  return (
    <div className="overflow-hidden rounded-[28px] border-[1.5px] border-forest bg-paper">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-4">
        <span className="font-mono text-[12.5px] uppercase tracking-[0.08em] text-muted">Try it · NVDA</span>
        <div className="flex flex-wrap gap-2">
          <Segmented
            label="Trade side"
            options={[
              { v: "buy", l: "Maya buys" },
              { v: "sell", l: "Maya sells" },
            ]}
            value={side}
            onChange={(v) => setSide(v as "buy" | "sell")}
          />
          <Segmented label="Your price band" options={BANDS.map((b) => ({ v: String(b), l: `${b}% band` }))} value={String(band)} onChange={(v) => setBand(Number(v))} />
        </div>
      </div>

      <div className="px-6 pb-7 pt-8 sm:px-8">
        <div className="mb-8 grid grid-cols-2 gap-4">
          <div>
            <p className="m-0 mb-1 text-[13.5px] text-muted">Real share price (Chainlink)</p>
            <p className="m-0 font-display text-[clamp(26px,3vw,36px)] font-extrabold tracking-[-0.02em] tabular-nums">{usd(REAL)}</p>
          </div>
          <div className="text-right">
            <p className="m-0 mb-1 text-[13.5px] text-muted">Price in the pool</p>
            <p className={twMerge("m-0 font-display text-[clamp(26px,3vw,36px)] font-extrabold tracking-[-0.02em] tabular-nums", ok ? "text-forest" : "text-persimmon")}>
              {usd(pool)}
            </p>
          </div>
        </div>

        {/* Scale */}
        <div className="relative h-14">
          <div className="absolute inset-x-0 top-6 h-2 rounded-full bg-persimmon/25" />
          <div
            className="absolute top-6 h-2 rounded-full bg-volt transition-all duration-300"
            style={{ left: pos(zone.from), width: `calc(${pos(zone.to)} - ${pos(zone.from)})` }}
          />
          <div className="absolute top-3 h-8 w-0.5 -translate-x-1/2 bg-forest" style={{ left: pos(0) }} />
          <span className="absolute -top-1 -translate-x-1/2 font-mono text-[11px] text-muted" style={{ left: pos(0) }}>
            real price
          </span>
          <div
            className={twMerge(
              "absolute top-[18px] size-5 -translate-x-1/2 rounded-full border-[2.5px] border-forest transition-colors",
              ok ? "bg-volt" : "bg-persimmon",
            )}
            style={{ left: pos(diff) }}
          />
          <label htmlFor={id} className="sr-only">
            Pool price difference from the real price, in percent
          </label>
          <input
            id={id}
            type="range"
            min={-RANGE}
            max={RANGE}
            step={0.1}
            value={diff}
            onChange={(e) => setDiff(Number(e.target.value))}
            className="absolute inset-x-0 top-3 h-8 w-full cursor-grab opacity-0 active:cursor-grabbing"
          />
        </div>
        <div className="mt-1 flex justify-between font-mono text-[11.5px] text-muted">
          <span>−{RANGE}%</span>
          <span>Drag to move the pool price</span>
          <span>+{RANGE}%</span>
        </div>

        <div
          aria-live="polite"
          className={twMerge(
            "mt-7 flex items-start gap-3 rounded-[18px] px-5 py-4 text-[15.5px] leading-snug transition-colors",
            ok ? "bg-volt/45 text-forest" : "bg-persimmon/15 text-persimmon-ink",
          )}
        >
          <span className="mt-0.5 font-mono text-[12px] font-semibold uppercase tracking-[0.08em]">{ok ? "Copied" : "Skipped"}</span>
          <span>{verdict.replace(/^(Copied|Skipped)\. /, "")}</span>
        </div>
      </div>
    </div>
  );
}

function Segmented({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { v: string; l: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-1 rounded-full border-[1.5px] border-forest bg-cream p-1">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          aria-pressed={value === o.v}
          onClick={() => onChange(o.v)}
          className="rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold text-forest aria-pressed:bg-forest aria-pressed:text-volt"
        >
          {o.l}
        </button>
      ))}
    </div>
  );
}
