"use client";

import { Flip } from "@/lib/gsap";

/**
 * The board's rows before a sort, period or filter change. The controls capture it just before they change
 * the URL; the table animates from it once the new rows render.
 */
let pending: Flip.FlipState | null = null;

export function captureRows() {
  pending = Flip.getState("[data-flip-id]");
}

export function takeRows(): Flip.FlipState | null {
  const s = pending;
  pending = null;
  return s;
}
