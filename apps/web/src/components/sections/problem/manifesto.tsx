"use client";

import { useRef, type ReactNode } from "react";
import { gsap, useGSAP, SplitText, motionOK } from "@/lib/gsap";

/**
 * A failure being struck out. The bar is an ::after scaled on X by --s (0 → 1), drawn from
 * the left. With reduced motion --s is 1, so every strike is already drawn.
 */
function Strike({ children }: { children: ReactNode }) {
  return (
    <span
      data-strike
      className="relative whitespace-nowrap [--s:0] after:pointer-events-none after:absolute after:-left-[0.02em] after:-right-[0.02em] after:top-[0.56em] after:h-[0.09em] after:origin-left after:rounded-[0.05em] after:bg-persimmon after:content-[''] after:[transform:scaleX(var(--s))] motion-reduce:[--s:1]"
    >
      {children}
    </span>
  );
}

/** Keeps a strike target and the punctuation after it on one line. */
function NoWrap({ children }: { children: ReactNode }) {
  return (
    <span data-nw className="whitespace-nowrap">
      {children}
    </span>
  );
}

/**
 * The problem, as one sentence. While you scroll, its words light up from .16 to full
 * opacity and each failure is struck through as it reaches the middle of the screen.
 */
export function Manifesto() {
  const ref = useRef<HTMLParagraphElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, (ctx) => {
        const p = ref.current!;
        let split: SplitText | undefined;
        let cancelled = false;

        // Split on the real glyphs. Only text nodes are split; the nowrap and strike spans stay.
        document.fonts.ready.then(() => {
          if (cancelled) return;
          ctx.add(() => {
            // aria "none": the words stay readable as ordinary inline text.
            split = SplitText.create(p, { type: "words", wordsClass: "w", tag: "span", aria: "none" });
            p.setAttribute("data-split", "");

            gsap.fromTo(
              split.words,
              { opacity: 0.16 },
              {
                opacity: 1,
                // GSAP's stock 0.5s (the prototype's), not the project default of 0.8s: under
                // scrub, per-word duration sets how gradually each word lights.
                duration: 0.5,
                stagger: 0.05,
                ease: "none",
                scrollTrigger: { trigger: p, start: "top 78%", end: "bottom 45%", scrub: 0.6 },
              },
            );

            p.querySelectorAll<HTMLElement>("[data-strike]").forEach((x) => {
              gsap.fromTo(
                x,
                { "--s": 0 },
                { "--s": 1, ease: "none", scrollTrigger: { trigger: x, start: "top 60%", end: "top 48%", scrub: 0.6 } },
              );
            });
          });
        });

        return () => {
          cancelled = true;
          split?.revert();
          p.removeAttribute("data-split");
        };
      });
    },
    { scope: ref },
  );

  // Size: the prototype's clamp, capped so the widest nowrap group ("hope they don't sell
  // into you.", 11.72em) always fits the column (100vw minus 2 × 20px padding). The cap only
  // bites below ~490px wide; elsewhere it's the prototype's size exactly.
  return (
    <p
      ref={ref}
      data-manifesto
      className="m-0 max-w-[17ch] font-display text-[min(clamp(38px,5.4vw,92px),calc((100vw_-_40px)/11.8))] font-bold leading-[1.04] tracking-[-0.035em] text-forest"
    >
      To copy a trader today, you{" "}
      <NoWrap>
        <Strike>hand your keys to a bot</Strike>,
      </NoWrap>{" "}
      <NoWrap>
        <Strike>wait on someone&apos;s server</Strike>
      </NoWrap>{" "}
      and{" "}
      <NoWrap>
        <Strike>buy after they already did</Strike>.
      </NoWrap>{" "}
      Then you{" "}
      <NoWrap>
        <Strike>hope they don&apos;t sell into you</Strike>.
      </NoWrap>
    </p>
  );
}
