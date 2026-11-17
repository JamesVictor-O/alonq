"use client";

import { useRef, type ReactNode } from "react";
import { gsap, useGSAP, motionOK } from "@/lib/gsap";

/** Fades and lifts its direct children in, staggered, when they scroll into view. */
export function Reveal({ children, className, stagger = 0.08 }: { children: ReactNode; className?: string; stagger?: number }) {
  const ref = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, () => {
        gsap.from(ref.current!.children, {
          y: 28,
          autoAlpha: 0,
          stagger,
          scrollTrigger: { trigger: ref.current, start: "top 85%" },
        });
      });
    },
    { scope: ref },
  );

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
