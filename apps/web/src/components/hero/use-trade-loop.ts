"use client";

import { useRef, type RefObject } from "react";
import { gsap, useGSAP, ScrollTrigger, motionOK } from "@/lib/gsap";
import { LAG, isSkipped, trades } from "./trades";
import { restOf, type FollowState } from "./use-follow";
import type { TapesHandle } from "./tapes";

type Refs = {
  scope: RefObject<HTMLElement | null>;
  o: RefObject<HTMLSpanElement | null>;
  coin: RefObject<HTMLSpanElement | null>;
  ring: RefObject<HTMLSpanElement | null>;
  tapes: RefObject<TapesHandle | null>;
  follow: RefObject<FollowState>;
};

export type TradeLoop = { trade: () => void; startAutoplay: () => void };

const AUTOPLAY_MS = 3800;
const REDUCE = "(prefers-reduced-motion: reduce)";

/**
 * One trade: the coin squashes, hops and lands, and the leader tape logs it. LAG seconds
 * later the ring repeats the hop and the vault tape logs the copy, or, for a skipped
 * trade, the ring shakes and the tape logs why. Call through the returned ref (from
 * events and timelines only, never during render).
 */
export function useTradeLoop({ scope, o, coin, ring, tapes, follow }: Refs) {
  const api = useRef<TradeLoop>({ trade: () => {}, startAutoplay: () => {} });

  useGSAP(
    (_, contextSafe) => {
      const mm = gsap.matchMedia();
      mm.add({ motion: motionOK, reduce: REDUCE }, (ctx) => {
        if (ctx.conditions!.reduce) {
          // No hops, no autoplay. The tapes open on the first four trades; a click logs the next.
          let ti = 4;
          api.current = {
            trade: () => {
              const tr = trades[ti++ % trades.length];
              tapes.current?.pushLeader(tr);
              tapes.current?.pushVault(tr);
            },
            startAutoplay: () => {},
          };
          return;
        }

        let ti = 0;
        let busy = false;
        const trade = contextSafe!(() => {
          if (busy) return;
          busy = true;
          const tr = trades[ti++ % trades.length];
          const s = o.current!.offsetWidth;
          const rest = restOf(s);
          const lean = follow.current.lean;
          const coinEl = coin.current!;
          const ringEl = ring.current!;

          const tl = gsap.timeline({ onComplete: () => void (busy = false) });
          tl.to(coinEl, { scaleX: 1.14, scaleY: 0.86, duration: 0.12, ease: "power2.in" })
            .to(coinEl, { y: lean.y - s * 0.62, scaleX: 0.92, scaleY: 1.08, duration: 0.32, ease: "power2.out" })
            .to(coinEl, { y: lean.y, scaleX: 1, scaleY: 1, duration: 0.5, ease: "bounce.out" })
            .add(() => tapes.current?.pushLeader(tr), 0.1);

          if (isSkipped(tr)) {
            tl.to(
              ringEl,
              { x: rest.x + lean.x - s * 0.06, duration: 0.08, yoyo: true, repeat: 5, ease: "sine.inOut" },
              LAG + 0.05,
            ).add(() => tapes.current?.pushVault(tr), LAG + 0.05);
          } else {
            tl.to(ringEl, { y: rest.y + lean.y - s * 0.62, duration: 0.34, ease: "power2.out" }, LAG)
              .to(ringEl, { y: rest.y + lean.y, duration: 0.5, ease: "bounce.out" }, LAG + 0.34)
              .add(() => tapes.current?.pushVault(tr), LAG + 0.1);
          }
        });

        // Autoplay only while the pointer is idle, the tab is visible and the hero is on screen.
        let onScreen = true;
        const watch = ScrollTrigger.create({
          trigger: scope.current,
          start: "top bottom",
          end: "bottom top",
          onToggle: (self) => (onScreen = self.isActive),
        });
        onScreen = watch.isActive;
        let timer: ReturnType<typeof setInterval> | undefined;

        api.current = {
          trade,
          startAutoplay: () => {
            clearInterval(timer);
            timer = setInterval(() => {
              if (!follow.current.active && !document.hidden && onScreen) trade();
            }, AUTOPLAY_MS);
          },
        };

        return () => {
          clearInterval(timer);
          api.current = { trade: () => {}, startAutoplay: () => {} };
        };
      });
    },
    { scope },
  );

  return api;
}
