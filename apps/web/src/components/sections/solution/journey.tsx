"use client";

import { useRef, type ReactNode } from "react";
import { gsap, useGSAP, ScrollTrigger, motionOK } from "@/lib/gsap";
import { steps } from "./steps";

/**
 * JetBrains Mono's latin subset has no U+2192, and next/font's metric fallback draws a wide
 * one. Set just the arrow in the system monospace face, as the prototype ends up doing.
 */
function WithArrow({ text }: { text: string }) {
  const parts = text.split("→");
  return parts.map((part, i) => (
    <span key={i}>
      {part}
      {i < parts.length - 1 && <span className="font-[ui-monospace,monospace]">→</span>}
    </span>
  ));
}

/** Scroll distance the section stays pinned for, in px. */
const PIN_DISTANCE = 2200;
/** Half the traveller's width: x positions the traveller's centre this far into a step. */
const HALF = 28;

/**
 * The pinned body of "02 · The solution". On desktop the container pins while a volt coin
 * (the trade) crosses the three steps; a lilac ring (the follower) follows on a much looser
 * scrub, so it always trails and then settles beside it. Each step lights as it's reached.
 *
 * `heading` (kicker + h2) and `footer` are server-rendered and passed in; this component
 * owns the container because the pin has to wrap them too.
 */
export function Journey({ heading, footer }: { heading: ReactNode; footer: ReactNode }) {
  const pin = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const section = pin.current!.closest("section")!;
      const q = gsap.utils.selector(pin);
      const mm = gsap.matchMedia();

      mm.add({ motion: motionOK, desktop: `${motionOK} and (min-width: 1024px)` }, (ctx) => {
        const { motion, desktop } = ctx.conditions!;
        if (!motion) return;

        gsap.fromTo(
          q("h2"),
          { y: 40, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.9, ease: "alonq", scrollTrigger: { trigger: section, start: "top 70%" } },
        );

        if (!desktop) return;

        const stepEls = q("[data-step]") as HTMLElement[];
        // Function-based so a refresh (resize, fonts) re-measures the steps.
        const xFor = (t: number) => {
          const first = stepEls[0].offsetLeft + HALF;
          const last = stepEls[2].offsetLeft + HALF;
          return first + (last - first) * t;
        };
        const range = { trigger: section, start: "top top", end: `+=${PIN_DISTANCE}`, invalidateOnRefresh: true };

        gsap.fromTo(
          q("[data-traveller]"),
          { x: () => xFor(0) },
          {
            x: () => xFor(1),
            ease: "none",
            scrollTrigger: {
              ...range,
              pin: pin.current,
              scrub: 0.3,
              onUpdate: (self) =>
                stepEls.forEach((s) => s.toggleAttribute("data-on", self.progress >= Number(s.dataset.at) - 0.08)),
            },
          },
        );
        // Same range, much heavier smoothing: the ring lags, overshoots the start, and settles last.
        gsap.fromTo(
          q("[data-ring]"),
          { x: () => xFor(0) - 90 },
          { x: () => xFor(1) + 34, ease: "none", scrollTrigger: { ...range, scrub: 2.2 } },
        );

        return () => stepEls.forEach((s) => s.removeAttribute("data-on"));
      });

      // Font metrics move the steps; re-measure once the brand fonts are in.
      let cancelled = false;
      document.fonts.ready.then(() => {
        if (!cancelled) ScrollTrigger.refresh();
      });
      return () => {
        cancelled = true;
      };
    },
    { scope: pin },
  );

  return (
    <div
      ref={pin}
      className="grid grid-rows-[auto_1fr] overflow-hidden px-[clamp(20px,3.2vw,48px)] pb-[clamp(40px,7vh,72px)] pt-[clamp(72px,11vh,120px)] lg:h-[100svh]"
    >
      <div>{heading}</div>

      <div className="relative self-end">
        {/* Rail, ring and traveller: desktop only. With reduced motion they rest beside step 3:
            its left edge is (2 × width + 2 × 48px gap) / 3, plus the traveller's 28px. */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1000 12"
          preserveAspectRatio="none"
          className="absolute inset-x-0 top-11 hidden h-3 w-full overflow-visible lg:block"
        >
          <line
            x1="0"
            y1="6"
            x2="1000"
            y2="6"
            stroke="var(--color-lilac)"
            strokeWidth="2"
            strokeDasharray="2 10"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div
          data-ring
          aria-hidden="true"
          className="absolute left-0 top-[22px] -ml-7 hidden size-14 rounded-full border-[7px] border-lilac lg:block motion-reduce:left-[calc((200%+96px)/3+62px)]"
        />
        <div
          data-traveller
          aria-hidden="true"
          className="absolute left-0 top-[22px] -ml-7 hidden size-14 lg:block motion-reduce:left-[calc((200%+96px)/3+28px)]"
        >
          <span className="absolute inset-0 z-[2] rounded-full bg-volt" />
        </div>

        <ol className="relative m-0 grid list-none gap-10 p-0 pt-16 lg:grid-cols-3 lg:gap-12 lg:pt-[120px]">
          {steps.map((s) => (
            <li
              key={s.label}
              data-step
              data-at={s.at}
              className="leading-[normal] transition-opacity duration-[400ms] ease-[ease] lg:motion-safe:opacity-[0.32] lg:motion-safe:data-[on]:opacity-100"
            >
              <span className="mb-3.5 block font-mono text-[13px] uppercase tracking-[0.09em] text-lilac">{s.label}</span>
              <h3 className="m-0 mb-3.5 font-display text-[clamp(30px,3vw,46px)] font-extrabold leading-none tracking-[-0.03em]">
                {s.title}
              </h3>
              <p className="m-0 mb-5 max-w-[30ch] text-[17px] leading-[1.5] text-cream/87">{s.text}</p>
              {s.proof.kind === "code" ? (
                <code className="inline-block rounded-[8px] bg-forest-soft px-3 py-2 font-mono text-[13.5px] text-cream">
                  <WithArrow text={s.proof.text} />
                </code>
              ) : (
                <span className="rounded-[7px] bg-volt px-2.5 py-1.5 font-mono text-[12px] uppercase tracking-[0.07em] text-forest">
                  {s.proof.text}
                </span>
              )}
            </li>
          ))}
        </ol>

        {footer}
      </div>
    </div>
  );
}
