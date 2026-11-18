import type { Ref } from "react";

export const GHOSTS = 14;

type Props = {
  oRef: Ref<HTMLSpanElement>;
  coinRef: Ref<HTMLSpanElement>;
  ringRef: Ref<HTMLSpanElement>;
};

/**
 * "Trade / al[o]ng." The o is the logo: a forest coin (the leader) above the letters and an
 * open plum ring (the follower) behind them, offset down-right. The ring's z-index of -1
 * resolves inside the h1's stacking context, so it passes behind the glyphs.
 *
 * data-masking clips each row while the intro raises the letters (see globals.css); the
 * intro removes it so the "g" descender and the ring aren't cut off.
 */
export function Headline({ oRef, coinRef, ringRef }: Props) {
  return (
    <h1
      data-intro="h1"
      data-masking=""
      aria-label="Trade along."
      className="relative z-[2] m-0 pt-[10vh] font-display text-[clamp(96px,30vw,280px)] font-extrabold leading-[0.8] tracking-[-0.058em] lg:pt-[8vh] lg:text-[clamp(108px,20.5vw,350px)]"
    >
      <span data-row className="-mb-[0.06em] block pb-[0.06em]">
        <span data-word="1" className="inline-block">
          Trade
        </span>
      </span>
      <span data-row className="-mb-[0.2em] block pb-[0.2em]">
        <span data-word="2" className="inline-block">
          al
          <span
            ref={oRef}
            aria-hidden="true"
            className="relative ml-[0.018em] mr-[0.012em] inline-block size-[0.53em] align-baseline"
          >
            {/* Rest offset (0.46, 0.42) × size, in CSS so it's right before any script runs. */}
            <span
              ref={ringRef}
              className="absolute inset-0 -z-1 rounded-full border-[0.068em] border-plum will-change-transform"
              style={{ transform: "translate(46%, 42%)" }}
            />
            <span ref={coinRef} className="absolute inset-0 z-[2] rounded-full bg-forest will-change-transform" />
            {Array.from({ length: GHOSTS }, (_, i) => (
              <span
                key={i}
                data-ghost
                className="pointer-events-none absolute left-0 top-0 z-0 -ml-[0.03em] -mt-[0.03em] size-[0.06em] rounded-full bg-plum opacity-0"
              />
            ))}
          </span>
          ng.
        </span>
      </span>
    </h1>
  );
}
