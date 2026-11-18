import { Kicker } from "@/components/site/kicker";
import { Reveal } from "@/components/motion/reveal";
import { Manifesto } from "./manifesto";

const notes = [
  { label: "Custody", text: "Exchanges hold your money. Bots hold keys that can trade your account." },
  { label: "Lag", text: "Your order goes in only after the trader's fills, at a worse price." },
  { label: "Exit risk", text: "A trader can pump a pool, let followers buy the top, and sell into them." },
];

/** "01 · The problem". Ported from docs/prototypes/landing.html (#problem). */
export function Problem() {
  return (
    <section
      id="problem"
      aria-labelledby="problem-title"
      className="relative bg-cream px-[clamp(20px,3.2vw,48px)] py-[clamp(96px,15vh,170px)]"
    >
      <noscript>
        <style>{`[data-manifesto]{opacity:1!important}`}</style>
      </noscript>
      <h2 id="problem-title" className="sr-only">
        The problem
      </h2>
      <Kicker>01 · The problem</Kicker>

      <Manifesto />

      <Reveal
        y={30}
        stagger={0.1}
        className="mt-[clamp(64px,10vh,120px)] grid gap-7 border-t-[1.5px] border-forest pt-7 lg:grid-cols-3 lg:gap-10"
      >
        {notes.map((n) => (
          <div key={n.label}>
            <b className="mb-2.5 block font-mono text-[12.5px] font-medium uppercase leading-[normal] tracking-[0.09em] text-persimmon">
              {n.label}
            </b>
            <p className="m-0 max-w-[30ch] text-[17px] leading-[1.5] text-body">{n.text}</p>
          </div>
        ))}
      </Reveal>

      <Reveal y={24} start="top 90%" className="mt-14">
        <p className="m-0 font-display text-[clamp(28px,3vw,44px)] font-extrabold leading-[normal] tracking-[-0.03em]">
          ALONQ removes <span className="rounded-[0.12em] bg-volt px-[0.15em]">all four.</span>
        </p>
      </Reveal>
    </section>
  );
}
