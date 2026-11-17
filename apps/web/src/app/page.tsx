import { ConnectButton } from "@/components/connect-button";
import { Lockup } from "@/components/brand/logo";
import { TrailMark } from "@/components/brand/trail-mark";
import { SplitHeading } from "@/components/motion/split-heading";
import { Reveal } from "@/components/motion/reveal";

const steps = [
  { n: "01", title: "Pick a trader", body: "Every number on their profile comes from the chain, not from them." },
  { n: "02", title: "Set your rules", body: "How much to copy, how far from the real stock price you'll accept, when to stop." },
  { n: "03", title: "Trade along", body: "When they trade, your vault copies in about a second, or tells you why it skipped." },
];

export default function Home() {
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-24 px-6 pb-32 pt-8">
      <header className="flex items-center justify-between">
        <Lockup className="text-3xl" />
        <ConnectButton />
      </header>

      <section className="grid items-center gap-10 md:grid-cols-[1.1fr_1fr]">
        <div className="flex flex-col gap-6">
          <p className="num text-sm uppercase tracking-[0.08em] text-muted">Copy trading for tokenized stocks</p>
          <SplitHeading as="h1" className="font-display text-6xl font-extrabold leading-[0.95] tracking-[-0.03em] md:text-7xl">
            Follow a trader. Keep your keys.
          </SplitHeading>
          <p className="max-w-md text-lg text-body">
            Your own vault copies their Stock Token trades on Robinhood Chain, checked against the real stock price. Reactive Network does the watching. Nobody holds your keys.
          </p>
        </div>
        <div className="aspect-square rounded-tile bg-volt">
          <TrailMark className="h-full w-full" />
        </div>
      </section>

      <Reveal className="grid gap-4 md:grid-cols-3">
        {steps.map((s) => (
          <article key={s.n} className="flex flex-col gap-3 rounded-card border-[1.5px] border-forest bg-paper p-6">
            <span className="num text-sm text-muted">{s.n}</span>
            <h3 className="font-display text-2xl font-bold tracking-[-0.02em]">{s.title}</h3>
            <p className="text-body">{s.body}</p>
          </article>
        ))}
      </Reveal>
    </main>
  );
}
