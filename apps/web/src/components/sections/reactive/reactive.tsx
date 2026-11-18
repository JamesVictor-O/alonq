import { Kicker } from "@/components/site/kicker";
import { ArrowText } from "@/components/site/arrow-text";
import { Reveal } from "@/components/motion/reveal";
import { EventTrace } from "./event-trace";
import { primitives } from "./primitives";

const omni = [
  { value: "~1s", caption: "Block time on Reactive Omni" },
  { value: "Instant", caption: "Finality, so copies don't wait" },
  { value: "0", caption: "Servers in the money path" },
];

/** "03 · Powered by Reactive". Ported from docs/prototypes/landing.html (#reactive). */
export function Reactive() {
  return (
    <section
      id="reactive"
      aria-labelledby="reactive-title"
      className="relative bg-paper px-[clamp(20px,3.2vw,48px)] py-[clamp(96px,15vh,170px)]"
    >
      <Kicker>03 · Powered by Reactive</Kicker>

      <EventTrace
        heading={
          <h2
            id="reactive-title"
            className="m-0 font-display text-[clamp(46px,6vw,104px)] font-extrabold leading-[0.92] tracking-[-0.045em]"
          >
            Why this only
            <br />
            works with Reactive.
          </h2>
        }
        intro={
          <p className="m-0 mb-[18px] max-w-[38ch] text-[19px] leading-[1.55] text-body">
            Copy trading needs something to watch one chain and act on it instantly, without holding anyone&apos;s keys. A
            reactive contract is exactly that. Compare one trade, on the same clock.
          </p>
        }
      />

      <Reveal
        y={30}
        stagger={0.08}
        className="mt-[clamp(72px,10vh,110px)] grid border-t-[1.5px] border-forest lg:grid-cols-4"
      >
        {primitives.map((p) => (
          <div
            key={p.label}
            className="border-line leading-[normal] max-lg:border-b max-lg:py-6 lg:border-r lg:py-[26px] lg:pr-[26px] lg:last:border-r-0 lg:not-first:pl-[26px]"
          >
            <span className="font-mono text-[12px] uppercase tracking-[0.08em] text-plum">{p.label}</span>
            <h3 className="mb-2.5 mt-3 font-display text-[30px] font-extrabold leading-[normal] tracking-[-0.03em]">
              {p.title}
            </h3>
            <p className="m-0 mb-4 text-[16px] leading-[1.5] text-body">{p.text}</p>
            <code className="block whitespace-pre-wrap rounded-[10px] bg-forest px-3.5 py-3 font-mono text-[12.5px] leading-[1.5] text-cream">
              <ArrowText text={p.code} />
            </code>
          </div>
        ))}
      </Reveal>

      <Reveal
        y={30}
        stagger={0.1}
        start="top 88%"
        className="mt-[clamp(56px,8vh,90px)] grid border-y-[1.5px] border-forest lg:grid-cols-3"
      >
        {omni.map((o) => (
          <div
            key={o.value}
            className="border-line max-lg:border-b max-lg:py-6 lg:border-r lg:py-[30px] lg:last:border-r-0 lg:not-first:pl-[30px]"
          >
            <b className="block font-display text-[clamp(56px,6.4vw,110px)] font-extrabold leading-[0.9] tracking-[-0.05em]">
              {o.value}
            </b>
            <span className="mt-3 block font-mono text-[12px] uppercase leading-[normal] tracking-[0.08em] text-muted">
              {o.caption}
            </span>
          </div>
        ))}
      </Reveal>
    </section>
  );
}
