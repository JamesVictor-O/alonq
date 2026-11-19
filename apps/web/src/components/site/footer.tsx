import { Mark } from "@/components/brand/logo";

const REPO = "https://github.com/JamesVictor-O/alonq";

// "#" marks links whose destination doesn't exist yet (X account, buildathon page).
const columns = [
  {
    title: "Product",
    links: [
      { label: "The problem", href: "#problem" },
      { label: "How it works", href: "#how" },
      { label: "Powered by Reactive", href: "#reactive" },
    ],
  },
  {
    title: "Build",
    links: [
      { label: "Docs", href: "#docs" },
      { label: "Contracts", href: `${REPO}/tree/main/contracts` },
      { label: "GitHub", href: REPO },
    ],
  },
  {
    title: "Follow",
    links: [
      { label: "X / @alonq", href: "#" },
      { label: "Reactive Omni Buildathon", href: "#" },
    ],
  },
];

/**
 * Site footer, on forest directly under the closing section. Ported from
 * docs/prototypes/landing.html (.close footer + .legal).
 */
export function Footer() {
  return (
    <footer className="bg-forest px-[clamp(20px,3.2vw,48px)] pb-10 pt-[clamp(96px,14vh,160px)] text-cream">
      <div className="grid grid-cols-2 gap-8 border-t border-forest-line pt-8 lg:grid-cols-[1.3fr_repeat(3,1fr)]">
        <div>
          <Mark leader="var(--color-volt)" follower="var(--color-lilac)" aria-hidden="true" className="size-[34px]" />
          <p className="m-0 mt-4 max-w-[26ch] text-[15px] leading-[1.5] text-cream/87">
            Keyless copy trading for tokenized stocks.
          </p>
        </div>
        {columns.map((c) => (
          <nav key={c.title} aria-labelledby={`footer-${c.title}`}>
            <h2
              id={`footer-${c.title}`}
              className="m-0 mb-3.5 font-mono text-[12px] font-medium uppercase leading-[normal] tracking-[0.09em] text-lilac"
            >
              {c.title}
            </h2>
            {c.links.map((l) => (
              <a
                key={l.label}
                href={l.href}
                className="mb-2.5 block text-[15px] leading-[normal] text-cream opacity-90 transition-colors hover:text-volt"
              >
                {l.label}
              </a>
            ))}
          </nav>
        ))}
      </div>
      <div className="mt-14 flex flex-wrap justify-between gap-6 font-mono text-[11.5px] uppercase leading-[normal] tracking-[0.07em] text-mist">
        <span>Built on Reactive Network &amp; Robinhood Chain</span>
        <span>Not financial advice · Not audited · Stock Tokens not available to U.S. persons</span>
      </div>
    </footer>
  );
}
