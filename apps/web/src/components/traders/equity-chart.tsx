"use client";

import { useRef } from "react";
import { gsap, useGSAP } from "@/lib/gsap";
import type { CurvePoint } from "@/lib/traders/types";

const W = 880;
const H = 300;
const PAD = { l: 64, r: 12, t: 12, b: 28 };
const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumSignificantDigits: 2 });
/** Axis labels: compact, signed with a real minus. */
const money = (v: number) => (Math.abs(v) < 0.5 ? "$0" : `${v < 0 ? "−" : ""}${compact.format(Math.abs(v))}`);
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * The leader's PnL against a simulated copier's, from the start of the period. Two flat lines in two brand
 * colours, no fills; the lines draw in on a page's first visit and when the period changes.
 */
export function EquityChart({ points, label }: { points: CurvePoint[]; label: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const mounted = useRef(false);
  useGSAP(
    () => {
      // The first draw belongs to the page's entry (data-anim="line"); this redraws when the period changes.
      if (!mounted.current) return void (mounted.current = true);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      gsap.fromTo("[data-line]", { drawSVG: "0%" }, { drawSVG: "100%", duration: 1.1, ease: "alonq", stagger: 0.15 });
    },
    { scope: ref, dependencies: [points], revertOnUpdate: true },
  );
  if (points.length < 2) return <p className="m-0 py-16 text-center text-[15px] text-muted">No trades to chart in this period.</p>;

  const values = points.flatMap((p) => [p.leader, p.copier]);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0 || 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / span) * (H - PAD.t - PAD.b);
  const line = (k: "leader" | "copier") => points.map((p) => `${x(p.t).toFixed(1)},${y(p[k]).toFixed(1)}`).join(" ");
  const ticks = [hi, (hi + lo) / 2, lo];

  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={1} />
          <text x={PAD.l - 10} y={y(v) + 4} textAnchor="end" className="fill-muted font-mono text-[11px]">
            {money(v)}
          </text>
        </g>
      ))}
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--color-forest)" strokeWidth={1} strokeDasharray="3 4" />
      <text x={PAD.l} y={H - 6} className="fill-muted font-mono text-[11px]">
        {day.format(new Date(t0 * 1000))}
      </text>
      <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-muted font-mono text-[11px]">
        {day.format(new Date(t1 * 1000))}
      </text>
      <polyline data-line data-anim="line" points={line("copier")} fill="none" stroke="var(--color-plum)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      <polyline data-line data-anim="line" points={line("leader")} fill="none" stroke="var(--color-forest)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
