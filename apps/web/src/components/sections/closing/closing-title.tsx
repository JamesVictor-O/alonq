"use client";

import { useRef } from "react";
import { gsap, useGSAP, ScrollTrigger, motionOK } from "@/lib/gsap";

/**
 * The closing "Trade along." The o is the logo again, on forest: a volt coin with a lilac
 * ring behind the letters. The rows rise in, the ring rolls in from the left and settles at
 * the logo offset, then the pair keeps the promise on a loop: the coin hops, and 1.1s later
 * the ring hops after it. The loop pauses while the section is off screen.
 */
export function ClosingTitle() {
  const ref = useRef<HTMLHeadingElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const coin = useRef<HTMLSpanElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, () => {
        const section = ref.current!.closest("section")!;
        const q = gsap.utils.selector(ref);

        gsap.from(q("[data-row]"), {
          yPercent: 30,
          opacity: 0,
          stagger: 0.1,
          duration: 1,
          ease: "alonq",
          scrollTrigger: { trigger: section, start: "top 70%" },
        });

        // Rest offset as percentages of the ring's own size (replaces the CSS translate).
        gsap.set(ring.current, { x: 0, y: 0, xPercent: 46, yPercent: 42 });
        gsap.fromTo(
          ring.current,
          { xPercent: -160, opacity: 0 },
          { xPercent: 46, opacity: 1, duration: 1.3, ease: "power3.out", scrollTrigger: { trigger: section, start: "top 55%" } },
        );

        const hop = { duration: 0.45, ease: "power2.out", yoyo: true, repeat: -1, repeatDelay: 2.6 };
        const loops = [
          gsap.to(coin.current, { yPercent: -18, ...hop }),
          gsap.to(ring.current, { yPercent: 24, ...hop, delay: 1.1 }),
        ];
        const watch = ScrollTrigger.create({
          trigger: section,
          start: "top bottom",
          end: "bottom top",
          onToggle: (self) => loops.forEach((t) => (self.isActive ? t.resume() : t.pause())),
        });
        if (!watch.isActive) loops.forEach((t) => t.pause());
      });
    },
    { scope: ref },
  );

  return (
    <h2
      ref={ref}
      data-closing-title
      aria-label="Trade along."
      className="m-0 font-display text-[clamp(96px,17vw,300px)] font-extrabold leading-[0.82] tracking-[-0.058em]"
    >
      <span data-row className="relative z-0 block">
        Trade
      </span>
      <span data-row className="relative z-0 block">
        al
        <span data-o2 aria-hidden="true" className="relative ml-[0.018em] mr-[0.012em] inline-block size-[0.53em]">
          <span
            ref={ring}
            data-r2
            className="absolute inset-0 -z-1 rounded-full border-[0.068em] border-lilac"
            style={{ transform: "translate(46%, 42%)" }}
          />
          <span ref={coin} data-c2 className="absolute inset-0 z-[2] rounded-full bg-volt" />
        </span>
        ng.
      </span>
    </h2>
  );
}
