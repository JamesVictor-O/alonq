"use client";

import { useRef } from "react";
import { gsap, useGSAP } from "@/lib/gsap";

/**
 * A number that counts up once on mount. The server renders the final value, so it's right without
 * JavaScript and under reduced motion; the animation only replays the climb.
 */
export function CountUp({ value, decimals = 0, prefix = "", suffix = "", signed = false, className }: { value: number; decimals?: number; prefix?: string; suffix?: string; signed?: boolean; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const text = (v: number) => {
    const abs = Math.abs(v).toFixed(decimals);
    const sign = Number(abs) === 0 ? "" : v > 0 ? (signed ? "+" : "") : "−";
    const grouped = Number(abs).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return `${sign}${prefix}${prefix ? grouped : abs}${suffix}`;
  };
  useGSAP(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const o = { v: 0 };
    gsap.to(o, { v: value, duration: 0.9, ease: "alonq", onUpdate: () => (el.textContent = text(o.v)), onComplete: () => (el.textContent = text(value)) });
  });
  return (
    <span ref={ref} className={className}>
      {text(value)}
    </span>
  );
}
