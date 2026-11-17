"use client";

import { useRef, type ElementType, type ReactNode } from "react";
import { gsap, useGSAP, SplitText, motionOK } from "@/lib/gsap";

type Props = {
  as?: ElementType;
  children: ReactNode;
  className?: string;
  delay?: number;
  /** Animate when scrolled into view instead of on mount. */
  onScroll?: boolean;
};

/** Headline that rises in word by word, masked. */
export function SplitHeading({ as: Tag = "h2", children, className, delay = 0, onScroll = false }: Props) {
  const ref = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(motionOK, () => {
        const split = SplitText.create(ref.current, { type: "words,lines", mask: "lines" });
        gsap.from(split.words, {
          yPercent: 110,
          duration: 0.9,
          stagger: 0.06,
          delay,
          scrollTrigger: onScroll ? { trigger: ref.current, start: "top 85%" } : undefined,
        });
        return () => split.revert();
      });
    },
    { scope: ref },
  );

  return (
    <Tag ref={ref} className={className}>
      {children}
    </Tag>
  );
}
