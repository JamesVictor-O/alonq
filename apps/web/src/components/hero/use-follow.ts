"use client";

import { useRef, type RefObject } from "react";
import { gsap, useGSAP, motionOK } from "@/lib/gsap";
import { LAG } from "./trades";

export type FollowState = {
  /** Where the coin is leaning, in px from rest. Trades hop from here. */
  lean: { x: number; y: number };
  /** True while the pointer has moved in the last 2.6s; autoplay waits for it. */
  active: boolean;
};

type Refs = {
  scope: RefObject<HTMLElement | null>;
  o: RefObject<HTMLSpanElement | null>;
  coin: RefObject<HTMLSpanElement | null>;
  ring: RefObject<HTMLSpanElement | null>;
  hint: RefObject<HTMLSpanElement | null>;
};

const IDLE_MS = 2600;
const GHOST_EVERY_MS = 70;

/** Ring rest offset, as a fraction of the coin's size: down-right, like the logo. */
export const restOf = (size: number) => ({ x: size * 0.46, y: size * 0.42 });

/**
 * The coin leans towards the pointer; the ring chases coin + rest offset with a 1.1s ease,
 * which is the visible "one second behind". While the ring is off target it drops plum
 * ghosts. Ghosts also trail the ring's hops during trades, on any pointer type.
 */
export function useFollow({ scope, o, coin, ring, hint }: Refs) {
  const state = useRef<FollowState>({ lean: { x: 0, y: 0 }, active: false });

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add({ motion: motionOK, fine: `${motionOK} and (pointer: fine)` }, (ctx) => {
        if (!ctx.conditions!.motion) return;
        const oEl = o.current!;
        const coinEl = coin.current!;
        const ringEl = ring.current!;

        // Cache the coin size; reading layout every frame isn't needed.
        let size = oEl.offsetWidth;
        const ro = new ResizeObserver(() => (size = oEl.offsetWidth));
        ro.observe(oEl);

        // --- Ghosts: a pool of 14, recycled.
        const ghosts = Array.from(oEl.querySelectorAll<HTMLElement>("[data-ghost]"));
        let gi = 0;
        let lastGhost = 0;
        const dropGhost = () => {
          const now = performance.now();
          if (now - lastGhost < GHOST_EVERY_MS) return;
          lastGhost = now;
          const g = ghosts[gi++ % ghosts.length];
          gsap.killTweensOf(g);
          gsap.set(g, {
            x: (gsap.getProperty(ringEl, "x") as number) + size / 2,
            y: (gsap.getProperty(ringEl, "y") as number) + size / 2,
          });
          gsap.fromTo(g, { opacity: 0.55, scale: 1 }, { opacity: 0, scale: 0.3, duration: 1.1, ease: "power1.out" });
        };
        const tick = () => {
          const rest = restOf(size);
          const dx = (gsap.getProperty(ringEl, "x") as number) - (gsap.getProperty(coinEl, "x") as number) - rest.x;
          const dy = (gsap.getProperty(ringEl, "y") as number) - (gsap.getProperty(coinEl, "y") as number) - rest.y;
          if (Math.hypot(dx, dy) > 4) dropGhost();
        };
        gsap.ticker.add(tick);

        // --- Pointer follow (fine pointers only; touch taps trade instead).
        let removePointer = () => {};
        if (ctx.conditions!.fine) {
          const coinX = gsap.quickTo(coinEl, "x", { duration: 0.45, ease: "power3" });
          const coinY = gsap.quickTo(coinEl, "y", { duration: 0.45, ease: "power3" });
          const ringX = gsap.quickTo(ringEl, "x", { duration: LAG, ease: "power2.out" });
          const ringY = gsap.quickTo(ringEl, "y", { duration: LAG, ease: "power2.out" });
          const lean = state.current.lean;
          let idle: ReturnType<typeof setTimeout> | undefined;

          const onMove = (e: PointerEvent) => {
            if (e.pointerType === "touch") return;
            const r = oEl.getBoundingClientRect();
            const s = r.width;
            const dx = e.clientX - (r.left + s / 2);
            const dy = e.clientY - (r.top + s / 2);
            const dist = Math.hypot(dx, dy) || 1;
            const k = Math.min(1, dist / (s * 6));
            lean.x = (dx / dist) * s * 0.3 * k;
            lean.y = (dy / dist) * s * 0.3 * k;
            coinX(lean.x);
            coinY(lean.y);
            const rest = restOf(s);
            ringX(lean.x + rest.x);
            ringY(lean.y + rest.y);
            if (!state.current.active) {
              state.current.active = true;
              if (hint.current) gsap.to(hint.current, { opacity: 0, duration: 0.4, overwrite: true });
            }
            clearTimeout(idle);
            idle = setTimeout(() => {
              state.current.active = false;
              lean.x = 0;
              lean.y = 0;
              coinX(0);
              coinY(0);
              const rest = restOf(oEl.offsetWidth);
              ringX(rest.x);
              ringY(rest.y);
            }, IDLE_MS);
          };

          const el = scope.current!;
          el.addEventListener("pointermove", onMove);
          removePointer = () => {
            el.removeEventListener("pointermove", onMove);
            clearTimeout(idle);
          };
        }

        return () => {
          gsap.ticker.remove(tick);
          ro.disconnect();
          removePointer();
          state.current.active = false;
          state.current.lean.x = 0;
          state.current.lean.y = 0;
        };
      });
    },
    { scope },
  );

  return state;
}
