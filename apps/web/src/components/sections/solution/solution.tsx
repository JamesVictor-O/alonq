import { Kicker } from "@/components/site/kicker";
import { Journey } from "./journey";

/** "02 · The solution". Ported from docs/prototypes/landing.html (#how). */
export function Solution() {
  return (
    <section id="how" aria-labelledby="how-title" className="bg-forest text-cream">
      <Journey
        heading={
          <>
            <Kicker className="text-lilac">02 · The solution</Kicker>
            <h2
              id="how-title"
              className="m-0 max-w-[12ch] font-display text-[clamp(52px,7.4vw,124px)] font-extrabold leading-[0.92] tracking-[-0.045em] text-cream"
            >
              One trade. Every vault. <em className="not-italic text-volt">About a second.</em>
            </h2>
          </>
        }
        footer={
          <p className="m-0 mt-12 flex flex-wrap justify-between gap-6 border-t border-forest-line pt-5 font-mono text-[12.5px] uppercase leading-[normal] tracking-[0.09em] text-lilac">
            Robinhood Chain · Reactive Network · Chainlink <span className="text-volt">No server in the money path</span>
          </p>
        }
      />
    </section>
  );
}
