"use client";

import { useRef, type ReactNode } from "react";
import { gsap, useGSAP, motionOK } from "@/lib/gsap";

/**
 * Pulls its child towards the pointer while the pointer is over it (25% of the offset on x,
 * 35% on y) and lets go on leave. Fine pointers only.
 */
export function Magnetic({ children }: { children: ReactNode }) {
  const wrap = useRef<HTMLSpanElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(`${motionOK} and (pointer: fine)`, () => {
        const el = wrap.current!.firstElementChild as HTMLElement;
        const x = gsap.quickTo(el, "x", { duration: 0.5, ease: "power3" });
        const y = gsap.quickTo(el, "y", { duration: 0.5, ease: "power3" });
        const onMove = (e: PointerEvent) => {
          const r = el.getBoundingClientRect();
          x((e.clientX - r.left - r.width / 2) * 0.25);
          y((e.clientY - r.top - r.height / 2) * 0.35);
        };
        const onLeave = () => {
          x(0);
          y(0);
        };
        el.addEventListener("pointermove", onMove);
        el.addEventListener("pointerleave", onLeave);
        return () => {
          el.removeEventListener("pointermove", onMove);
          el.removeEventListener("pointerleave", onLeave);
        };
      });
    },
    { scope: wrap },
  );

  return (
    <span ref={wrap} className="inline-flex">
      {children}
    </span>
  );
}
