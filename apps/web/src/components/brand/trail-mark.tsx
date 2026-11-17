"use client";

import { useRef } from "react";
import { gsap, useGSAP, motionOK } from "@/lib/gsap";

/**
 * Animated hero mark. The leader coin moves along a hand-drawn trail, the follower
 * ring arrives a beat later and settles beside it, then the pair breathes together.
 */
export function TrailMark({ className }: { className?: string }) {
  const ref = useRef<SVGSVGElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, () => {
        const tl = gsap.timeline({ delay: 0.2 });
        tl.from("[data-part=trail]", { drawSVG: "0%", duration: 1.4, ease: "power2.inOut" })
          .from("[data-part=leader]", { x: -230, y: 230, scale: 0.4, transformOrigin: "50% 50%", duration: 1.3 }, 0.1)
          .from("[data-part=follower]", { x: -300, y: 170, scale: 0.4, autoAlpha: 0, transformOrigin: "50% 50%", duration: 1.3 }, 0.38)
          .to("[data-part=trail]", { autoAlpha: 0, duration: 0.5 }, ">-0.1")
          .to("[data-part=pair]", { scale: 1.03, transformOrigin: "50% 50%", duration: 1.6, yoyo: true, repeat: -1, ease: "sine.inOut" });
      });
    },
    { scope: ref },
  );

  return (
    <svg ref={ref} viewBox="0 0 400 400" className={className} aria-hidden="true">
      <path
        data-part="trail"
        d="M-20 380 C 60 300, 90 360, 150 290 S 210 170, 165 165"
        fill="none"
        stroke="var(--color-forest)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="2 12"
      />
      <g data-part="pair">
        <circle data-part="follower" cx="236" cy="230" r="78" fill="none" stroke="var(--color-plum)" strokeWidth="20" />
        <circle data-part="leader" cx="165" cy="165" r="78" fill="var(--color-forest)" />
      </g>
    </svg>
  );
}
