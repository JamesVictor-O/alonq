"use client";

import { useRef, type ReactNode } from "react";
import { gsap, useGSAP, motionOK } from "@/lib/gsap";

type Props = {
  children: ReactNode;
  className?: string;
  stagger?: number;
  /** Distance each child rises, in px. */
  y?: number;
  /** ScrollTrigger start for the wrapper, e.g. "top 85%". */
  start?: string;
  /** Per-child duration in seconds; defaults to the project default (0.8). */
  duration?: number;
};

/** Fades and lifts its direct children in, staggered, when the wrapper scrolls into view. */
export function Reveal({ children, className, stagger = 0.08, y = 28, start = "top 85%", duration }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, () => {
        gsap.from(ref.current!.children, {
          y,
          autoAlpha: 0,
          stagger,
          ...(duration === undefined ? {} : { duration }),
          scrollTrigger: { trigger: ref.current, start },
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
