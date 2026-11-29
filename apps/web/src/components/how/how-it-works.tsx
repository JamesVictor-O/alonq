import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowDownUp,
  BadgeCheck,
  Clock3,
  Gauge,
  KeyRound,
  LogOut,
  MoonStar,
  PieChart,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  type LucideIcon,
} from "lucide-react";
import { twMerge } from "tailwind-merge";
import { Lockup, Mark } from "@/components/brand/logo";
import { Kicker } from "@/components/site/kicker";
import { Reveal } from "@/components/motion/reveal";
import { PillArrow, primaryPill } from "@/components/site/nav";
import { AppButton } from "./app-button";
import { TransitionLink } from "@/components/transition/transition-link";
import { CopyFlow } from "./copy-flow";
import { PriceBand } from "./price-band";

const pad = "px-[clamp(20px,3.2vw,48px)]";
const section = `${pad} py-[clamp(88px,13vh,150px)]`;
const h2 = "m-0 max-w-[16ch] font-display text-[clamp(40px,5.6vw,88px)] font-extrabold leading-[0.95] tracking-[-0.04em]";
const lead = "m-0 max-w-[58ch] text-[clamp(17px,1.35vw,20px)] leading-[1.55]";

const CHAPTERS = [
  { id: "problem", n: "01", label: "The problem" },
  { id: "vault", n: "02", label: "Your vault" },
  { id: "one-trade", n: "03", label: "One trade" },
  { id: "reactive", n: "04", label: "Reactive" },
  { id: "rules", n: "05", label: "Your rules" },
  { id: "log", n: "06", label: "Copy log" },
  { id: "traders", n: "07", label: "Finding traders" },
];

/** The "How it works" story: why ALONQ exists, what it does, and where Reactive Network comes in. */
export function HowItWorks() {
  return (
    <div className="bg-cream text-forest">
      <Header />
      <main>
        <Intro />
        <Problem />
        <Vault />
        <OneTrade />
        <WhyReactive />
        <Rules />
        <CopyLog />
        <Traders />
        <Recap />
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- header

function Header() {
  return (
    <header className={twMerge(pad, "sticky top-0 z-30 border-b border-line/70 bg-cream/90 backdrop-blur-md")}>
      <div className="flex h-[72px] items-center justify-between gap-4">
        <Link href="/" aria-label="ALONQ home" className="flex items-center">
          <Lockup className="text-[26px]" />
        </Link>
        <nav aria-label="Chapters" className="hidden items-center gap-6 text-[14px] font-medium xl:flex">
          {CHAPTERS.map((c) => (
            <a key={c.id} href={`#${c.id}`} className="text-body transition-colors hover:text-forest">
              {c.label}
            </a>
          ))}
        </nav>
        <AppButton className="h-11 px-5 text-[14.5px]" />
      </div>
    </header>
  );
}

function Chapter({ id, n, title, children, className, kickerClass }: { id: string; n: string; title: ReactNode; children?: ReactNode; className?: string; kickerClass?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={twMerge(section, "scroll-mt-[72px]", className)}>
      <Reveal y={30} stagger={0.1}>
        <Kicker className={kickerClass}>
          {n} · {CHAPTERS.find((c) => c.id === id)?.label}
        </Kicker>
        <h2 id={`${id}-title`} className={h2}>
          {title}
        </h2>
      </Reveal>
      {children}
    </section>
  );
}

// ----------------------------------------------------------------------------------------- intro

function Intro() {
  const short = [
    { k: "You", t: "Put USDG in a vault that only you can withdraw from." },
    { k: "Pick", t: "Choose a stock trader to follow, and set your rules." },
    { k: "Copy", t: "When they trade, your vault copies in about a second, within your rules." },
  ];
  return (
    <section className={twMerge(pad, "pb-[clamp(72px,11vh,130px)] pt-[clamp(56px,9vh,110px)]")}>
      <Reveal y={36} stagger={0.12} duration={0.9}>
        <Kicker>How ALONQ works</Kicker>
        <h1 className="m-0 max-w-[13ch] font-display text-[clamp(52px,8.4vw,140px)] font-extrabold leading-[0.9] tracking-[-0.045em]">
          Copy great traders. <span className="rounded-[0.1em] bg-volt px-[0.1em]">Keep your keys.</span>
        </h1>
        <p className={twMerge(lead, "mt-9 text-body")}>
          ALONQ lets you automatically copy the trades of someone who&apos;s good at trading tokenized stocks (Tesla,
          Nvidia, Apple and more on Robinhood Chain) without ever handing your money or your keys to anyone. This page
          follows one trade from start to finish.
        </p>
      </Reveal>

      <Reveal y={28} stagger={0.1} start="top 92%" className="mt-14 grid gap-4 md:grid-cols-3">
        {short.map((s, i) => (
          <div key={s.k} className="rounded-[24px] border-[1.5px] border-forest bg-paper p-6">
            <div className="mb-8 flex items-center justify-between">
              <span className="font-mono text-[12.5px] uppercase tracking-[0.09em] text-muted">{String(i + 1).padStart(2, "0")}</span>
              <span className={twMerge("rounded-full px-3 py-1 text-[13px] font-semibold", ["bg-volt", "bg-lilac", "bg-forest text-volt"][i])}>{s.k}</span>
            </div>
            <p className="m-0 text-[19px] font-medium leading-[1.4]">{s.t}</p>
          </div>
        ))}
      </Reveal>

      <nav aria-label="Chapters" className="mt-12 flex flex-wrap gap-2">
        {CHAPTERS.map((c) => (
          <a
            key={c.id}
            href={`#${c.id}`}
            className="rounded-full border-[1.5px] border-forest/20 px-4 py-2 text-[14px] font-medium transition-colors hover:border-forest hover:bg-paper"
          >
            <span className="mr-2 font-mono text-[12px] text-muted">{c.n}</span>
            {c.label}
          </a>
        ))}
      </nav>
    </section>
  );
}

// --------------------------------------------------------------------------------------- problem

function Problem() {
  const pains: { icon: LucideIcon; tone: string; title: string; text: string }[] = [
    {
      icon: KeyRound,
      tone: "bg-persimmon text-cream",
      title: "Someone else holds the keys",
      text: "Exchanges keep your money on their books. Copy bots hold keys or API permissions that can trade your account. If they're hacked or go dark, so does your money.",
    },
    {
      icon: Clock3,
      tone: "bg-butter",
      title: "You always buy later, and higher",
      text: "Your order goes in only after the trader's fills. In a fast market you get a worse price than the person you're copying.",
    },
    {
      icon: TrendingDown,
      tone: "bg-lilac",
      title: "The trader can dump on you",
      text: "A trader can push a pool's price up, let followers buy the top, and sell into them. On most onchain assets, nothing stops it.",
    },
    {
      icon: ShieldAlert,
      tone: "bg-mist",
      title: "Stock tokens bring new traps",
      text: "Look-alike tokens share a stock's name. Real markets close on weekends while onchain pools keep trading on stale prices.",
    },
  ];
  return (
    <Chapter id="problem" n="01" title={<>Meet Maya. She&apos;s good at trading stocks.</>}>
      <Reveal y={24} start="top 88%" className="mt-8">
        <p className={twMerge(lead, "text-body")}>
          Maya trades Stock Tokens on Robinhood Chain from her own wallet, and she&apos;s been right more often than not.
          You&apos;d like your money to do what hers does. Today, every way to copy her asks you to accept at least one of these:
        </p>
      </Reveal>
      <Reveal y={30} stagger={0.08} start="top 85%" className="mt-12 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {pains.map((p) => (
          <div key={p.title} className="flex flex-col rounded-[24px] bg-paper p-6">
            <span className={twMerge("mb-10 grid size-14 place-items-center rounded-2xl", p.tone)}>
              <p.icon size={26} strokeWidth={1.7} />
            </span>
            <h3 className="m-0 mb-2 text-[20px] font-semibold leading-snug">{p.title}</h3>
            <p className="m-0 text-[15.5px] leading-[1.55] text-body">{p.text}</p>
          </div>
        ))}
      </Reveal>
      <Reveal y={20} start="top 92%" className="mt-12">
        <p className="m-0 font-display text-[clamp(26px,2.8vw,40px)] font-extrabold leading-[1.15] tracking-[-0.03em]">
          ALONQ was built so you don&apos;t have to accept <span className="rounded-[0.12em] bg-volt px-[0.15em]">any of them.</span>
        </p>
      </Reveal>
    </Chapter>
  );
}

// ----------------------------------------------------------------------------------------- vault

function Vault() {
  const roles = [
    {
      who: "You",
      tag: "Owner",
      tagCls: "bg-volt text-forest",
      can: ["Deposit and withdraw any time, no lock-up", "Change your rules, pause, or close"],
      cannot: [],
    },
    {
      who: "ALONQ's executor",
      tag: "Can only copy",
      tagCls: "bg-lilac text-forest",
      can: ["Ask your vault to copy a buy or a sell, within your rules"],
      cannot: ["Send your funds anywhere else"],
    },
    {
      who: "Everyone else, the ALONQ team included",
      tag: "No access",
      tagCls: "bg-persimmon text-cream",
      can: [],
      cannot: ["Withdraw, trade, or change your rules"],
    },
  ];
  return (
    <Chapter id="vault" n="02" title={<>Step one: a vault that answers only to you.</>} className="bg-forest text-cream" kickerClass="text-lilac">
      <div className="mt-10 grid items-start gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Reveal y={24} stagger={0.1}>
          <p className={twMerge(lead, "text-cream/85")}>
            When you follow Maya, ALONQ creates a smart contract vault that belongs to your wallet. You fund it with USDG
            (a dollar stablecoin), and it holds the Stock Tokens it buys.
          </p>
          <p className={twMerge(lead, "mt-5 text-cream/85")}>
            It isn&apos;t a pooled fund and it isn&apos;t an exchange account. Every follower has their own vault and their own
            rules, and the code decides who can do what.
          </p>
        </Reveal>

        <Reveal y={30} stagger={0.1} start="top 85%" className="flex flex-col gap-3">
          <div className="flex items-center gap-4 rounded-[24px] bg-volt p-5 text-forest">
            <Mark leader="var(--color-forest)" follower="var(--color-plum)" className="size-12 shrink-0" aria-hidden="true" />
            <div>
              <p className="m-0 font-display text-[22px] font-extrabold tracking-[-0.02em]">Your vault</p>
              <p className="m-0 font-mono text-[12.5px]">USDG + the Stock Tokens it copies</p>
            </div>
          </div>
          {roles.map((r) => (
            <div key={r.who} className="rounded-[22px] border border-forest-line bg-forest-soft/40 p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[17px] font-semibold">{r.who}</span>
                <span className={twMerge("rounded-full px-3 py-1 text-[12.5px] font-semibold", r.tagCls)}>{r.tag}</span>
              </div>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[15px] leading-snug">
                {r.can.map((c) => (
                  <li key={c} className="flex gap-2.5">
                    <span className="text-volt">✓</span>
                    {c}
                  </li>
                ))}
                {r.cannot.map((c) => (
                  <li key={c} className="flex gap-2.5 text-cream/75">
                    <span className="text-persimmon">✕</span>
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Reveal>
      </div>
    </Chapter>
  );
}

// ------------------------------------------------------------------------------------- one trade

function OneTrade() {
  return (
    <Chapter id="one-trade" n="03" title={<>Maya buys NVDA. Here&apos;s the next second.</>}>
      <Reveal y={24} start="top 88%" className="mb-14 mt-8">
        <p className={twMerge(lead, "text-body")}>
          Six steps, two blockchains, and no server anywhere in the path. Click a step or let it play.
        </p>
      </Reveal>
      <CopyFlow />
    </Chapter>
  );
}

// -------------------------------------------------------------------------------------- reactive

function WhyReactive() {
  const rows = [
    { bot: "A server polls the chain over and over, looking for Maya's trades", rx: "A contract subscribes to Maya's trades and runs only when one happens" },
    { bot: "The bot holds keys or permissions for every follower's account", rx: "The callback can only reach ALONQ's executor, which can only copy within each vault's rules" },
    { bot: "If the server is down or hacked, copies stop, or worse", rx: "Watching and triggering happen onchain, and anyone can verify them on Reactscan" },
    { bot: "You trust a company's backend", rx: "You can read the contracts and the full transaction trail" },
  ];
  const features = [
    { t: "Event subscriptions", d: "Listens for one exact thing: a Stock Token moving to or from a trader someone follows." },
    { t: "react()", d: "Onchain logic that filters out gifts and spam before anything is copied." },
    { t: "Cross-chain callbacks", d: "Reactive Network calls ALONQ's executor on Robinhood Chain." },
    { t: "Callback authentication", d: "The executor accepts only callbacks sent on behalf of ALONQ's reactive contract." },
    { t: "Self-continuation", d: "A trader with thousands of followers? The executor asks for the next batch, and Reactive sends it." },
    { t: "About one second", d: "Fast blocks mean your copy lands about a second after the trader." },
  ];
  return (
    <Chapter id="reactive" n="04" title={<>Where Reactive Network comes in.</>} className="bg-forest text-cream" kickerClass="text-lilac">
      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Reveal y={24} stagger={0.1}>
          <p className={twMerge(lead, "text-cream/85")}>
            Something has to notice when Maya trades and act on it. On most chains, a contract can&apos;t do that on its own:
            it only runs when someone calls it. So copy trading has always needed a bot, and the bot needed your keys.
          </p>
          <p className={twMerge(lead, "mt-5 text-cream/85")}>
            <b className="text-volt">Reactive Network</b> is a blockchain whose contracts can watch events on other chains and
            respond to them by themselves, an onchain &ldquo;when this happens, do that.&rdquo; For ALONQ, it replaces the bot,
            and with it the key you&apos;d have handed over.
          </p>
        </Reveal>

        <Reveal y={30} stagger={0.08} start="top 85%" className="overflow-hidden rounded-[24px] border border-forest-line">
          <div className="grid grid-cols-2 bg-forest-soft/50 font-mono text-[12px] uppercase tracking-[0.08em]">
            <span className="px-5 py-3.5 text-persimmon">With a bot</span>
            <span className="border-l border-forest-line px-5 py-3.5 text-volt">With Reactive</span>
          </div>
          {rows.map((r) => (
            <div key={r.rx} className="grid grid-cols-2 border-t border-forest-line text-[14.5px] leading-[1.45]">
              <p className="m-0 px-5 py-4 text-cream/65">{r.bot}</p>
              <p className="m-0 border-l border-forest-line px-5 py-4">{r.rx}</p>
            </div>
          ))}
        </Reveal>
      </div>

      <Reveal y={24} stagger={0.06} start="top 88%" className="mt-16 grid gap-px overflow-hidden rounded-[24px] bg-forest-line sm:grid-cols-2 lg:grid-cols-3">
        {features.map((f) => (
          <div key={f.t} className="bg-forest p-6">
            <p className="m-0 mb-2 font-mono text-[13px] text-volt">{f.t}</p>
            <p className="m-0 text-[15px] leading-[1.5] text-cream/85">{f.d}</p>
          </div>
        ))}
      </Reveal>

      <Reveal y={20} start="top 92%" className="mt-14">
        <p className="m-0 font-display text-[clamp(26px,2.8vw,40px)] font-extrabold leading-[1.15] tracking-[-0.03em]">
          Reactive isn&apos;t an add-on to ALONQ. <span className="text-volt">It is the copy engine.</span>
        </p>
      </Reveal>
    </Chapter>
  );
}

// ----------------------------------------------------------------------------------------- rules

function Rules() {
  const rules: { icon: LucideIcon; title: string; example: string }[] = [
    { icon: Gauge, title: "Copy size", example: "Copy 10% of each trade, up to $25" },
    { icon: ArrowDownUp, title: "Price check", example: "Skip if the price is more than 1% from the real price (2% on weekends)" },
    { icon: PieChart, title: "Exposure cap", example: "Never put more than 40% in one stock" },
    { icon: TrendingDown, title: "Stop-loss", example: "Sell everything to USDG if the vault falls below $80" },
    { icon: MoonStar, title: "Copying 24/7", example: "On weekends, compare to Friday's close with a wider check" },
    { icon: BadgeCheck, title: "Official tokens only", example: "Look-alike tickers are never bought" },
    { icon: LogOut, title: "Exit any time", example: "Withdraw everything, whenever you like" },
  ];
  return (
    <Chapter id="rules" n="05" title={<>Your rules aren&apos;t settings. They&apos;re code.</>}>
      <Reveal y={24} start="top 88%" className="mt-8">
        <p className={twMerge(lead, "text-body")}>
          You set the rules when you follow someone. They live in your vault, and every copy has to pass them. No one
          at ALONQ can skip them for you.
        </p>
      </Reveal>

      <Reveal y={26} stagger={0.06} start="top 88%" className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {rules.map((r) => (
          <div key={r.title} className="rounded-[22px] bg-paper p-5">
            <r.icon size={22} strokeWidth={1.7} className="mb-6 text-plum" />
            <p className="m-0 mb-1 text-[17px] font-semibold">{r.title}</p>
            <p className="m-0 text-[14.5px] leading-snug text-body">{r.example}</p>
          </div>
        ))}
        <div className="rounded-[22px] bg-forest p-5 text-cream">
          <p className="m-0 mb-3 font-mono text-[12px] uppercase tracking-[0.08em] text-lilac">Copy size, worked out</p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 font-mono text-[13px] leading-snug">
            <li>Maya buys $550 of NVDA</li>
            <li className="text-cream/70">10% of it = $55</li>
            <li className="text-cream/70">your cap = $25</li>
            <li className="text-volt">your vault buys $25</li>
          </ul>
        </div>
      </Reveal>

      <div className="mt-[clamp(72px,11vh,120px)] grid items-center gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <Reveal y={24} stagger={0.1}>
          <h3 className="m-0 mb-5 font-display text-[clamp(30px,3.4vw,52px)] font-extrabold leading-[1] tracking-[-0.035em]">
            Why we started with stocks.
          </h3>
          <p className={twMerge(lead, "text-body")}>
            On a memecoin, the &ldquo;price&rdquo; is whatever the pool says, so a trader can pump it and sell into their own
            followers. A Stock Token has an outside reference: the real share price, from Chainlink, which no onchain
            trader can move.
          </p>
          <p className={twMerge(lead, "mt-5 text-body")}>
            Your vault swaps with a minimum it will accept, worked out from that real price. If the pool has been pushed
            too far, the swap doesn&apos;t happen and the skip is recorded. Try it.
          </p>
        </Reveal>
        <Reveal y={30} start="top 85%">
          <PriceBand />
        </Reveal>
      </div>
    </Chapter>
  );
}

// ------------------------------------------------------------------------------------------- log

function CopyLog() {
  const entries = [
    { ok: true, title: "Copied · Bought NVDA for $25.00", why: "1.2 seconds after Maya" },
    { ok: false, title: "Skipped · NVDA buy", why: "The pool was 1.6% above NVDA's real price. Your limit is 1%." },
    { ok: true, title: "Copied · Sold 50% of your TSLA", why: "Maya sold half of hers, so your vault did the same" },
    { ok: false, title: "Skipped · AAPL buy", why: "Weekend price 3.1% from Friday's close. Your weekend limit is 2%." },
    { ok: false, title: "Skipped · NVDA buy", why: "It would put 46% of your vault in NVDA. Your limit is 40%." },
  ];
  return (
    <Chapter id="log" n="06" title={<>Every copy, and every skip, explained.</>} className="bg-paper">
      <div className="mt-10 grid items-start gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <Reveal y={24}>
          <p className={twMerge(lead, "text-body")}>
            Your vault doesn&apos;t just act, it says why. Each copy or skip is recorded onchain with a reason, and the app
            turns it into a sentence. When something didn&apos;t copy, you&apos;ll know it was your rules doing their job.
          </p>
          <p className="m-0 mt-6 font-mono text-[12px] uppercase tracking-[0.08em] text-muted">Example entries</p>
        </Reveal>
        <Reveal y={22} stagger={0.07} start="top 85%" className="flex flex-col gap-2.5">
          {entries.map((e) => (
            <div key={e.title + e.why} className="flex items-start gap-4 rounded-[20px] border border-hairline bg-card p-4 sm:p-5">
              <span className={twMerge("grid size-10 shrink-0 place-items-center rounded-xl", e.ok ? "bg-volt" : "bg-butter/70")}>
                {e.ok ? <ShieldCheck size={19} strokeWidth={1.8} /> : <ShieldAlert size={19} strokeWidth={1.8} />}
              </span>
              <div className="min-w-0">
                <p className="m-0 text-[16px] font-semibold">{e.title}</p>
                <p className="m-0 mt-0.5 text-[14.5px] leading-snug text-body">{e.why}</p>
              </div>
            </div>
          ))}
        </Reveal>
      </div>
    </Chapter>
  );
}

// --------------------------------------------------------------------------------------- traders

function Traders() {
  const parts = [
    { label: "What a copier would have made (30 days)", w: 30 },
    { label: "Deepest drop (90 days)", w: 20 },
    { label: "Length of track record", w: 15 },
    { label: "How long they hold", w: 15 },
    { label: "How much their trades move the pool", w: 10 },
    { label: "Week-to-week consistency", w: 10 },
  ];
  const flags = ["Smart contracts, not people", "150+ trades a day", "Buying and selling in the same block", "Wash trading"];
  return (
    <Chapter id="traders" n="07" title={<>So, who should you follow?</>}>
      <div className="mt-10 grid items-start gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <Reveal y={24} stagger={0.1}>
          <p className={twMerge(lead, "text-body")}>
            Every wallet that trades Stock Tokens on Robinhood Chain is already a trader you can look at. ALONQ reads
            their trades straight from the chain, so no one can sign up with made-up numbers.
          </p>
          <p className={twMerge(lead, "mt-5 text-body")}>
            The leaderboard doesn&apos;t rank by how much a trader made. It ranks by <b>Copy fit</b>: how well they suit
            being copied by a vault a second behind them. Their trades are replayed at the price a copier would really
            have got.
          </p>
          <div className="mt-8 flex flex-wrap gap-2">
            {flags.map((f) => (
              <span key={f} className="rounded-full bg-persimmon/12 px-3 py-1.5 text-[13.5px] font-medium text-persimmon-ink">
                ⚑ {f}
              </span>
            ))}
          </div>
          <p className="m-0 mt-3 text-[14px] text-muted">Wallets like these are flagged before you can follow them.</p>
        </Reveal>

        <Reveal y={30} start="top 85%" className="rounded-[28px] border-[1.5px] border-forest bg-paper p-6 sm:p-8">
          <div className="mb-6 flex items-baseline justify-between gap-4">
            <p className="m-0 font-display text-[26px] font-extrabold tracking-[-0.02em]">Copy fit</p>
            <p className="m-0 font-mono text-[12.5px] text-muted">0–100 points</p>
          </div>
          <ul className="m-0 flex list-none flex-col gap-4 p-0">
            {parts.map((p) => (
              <li key={p.label}>
                <div className="mb-1.5 flex justify-between gap-4 text-[14.5px]">
                  <span>{p.label}</span>
                  <span className="font-mono text-muted">{p.w}</span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-hairline">
                  <div className="h-full rounded-full bg-forest" style={{ width: `${(p.w / 30) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
          <TransitionLink href="/traders" className={twMerge(primaryPill, "mt-8")}>
            Browse traders <PillArrow />
          </TransitionLink>
        </Reveal>
      </div>
    </Chapter>
  );
}

// ----------------------------------------------------------------------------------------- recap

function Recap() {
  const points = [
    { t: "Your money stays yours.", d: "A vault only you can withdraw from. No pooled funds, no keys handed over." },
    { t: "Copies happen onchain.", d: "Reactive Network sees the trade and triggers your vault. No server in the money path." },
    { t: "Your rules are enforced.", d: "Size, real-price checks, exposure and stop-loss, checked by your vault on every copy." },
  ];
  return (
    <section className={twMerge(section, "bg-volt")}>
      <Reveal y={30} stagger={0.1}>
        <Kicker className="text-forest">In one breath</Kicker>
        <h2 className="m-0 max-w-[18ch] font-display text-[clamp(40px,5.6vw,88px)] font-extrabold leading-[0.95] tracking-[-0.04em]">
          Follow a trader. Keep your keys. Know why every trade happened.
        </h2>
      </Reveal>
      <Reveal y={24} stagger={0.08} start="top 88%" className="mt-14 grid gap-6 border-t-[1.5px] border-forest pt-8 md:grid-cols-3">
        {points.map((p) => (
          <div key={p.t}>
            <p className="m-0 mb-2 text-[19px] font-semibold">{p.t}</p>
            <p className="m-0 max-w-[34ch] text-[15.5px] leading-[1.5] text-body">{p.d}</p>
          </div>
        ))}
      </Reveal>
      <div className="mt-14 flex flex-wrap items-center gap-3">
        <TransitionLink href="/traders" className={primaryPill}>
          Follow a trader <PillArrow />
        </TransitionLink>
        <TransitionLink href="/traders" className="inline-flex h-12 items-center rounded-full border-[1.5px] border-forest px-[22px] text-[15px] font-semibold">
          Browse traders
        </TransitionLink>
        <a
          href="https://github.com/JamesVictor-O/alonq#readme"
          target="_blank"
          rel="noreferrer"
          className="ml-1 text-[15px] font-medium underline underline-offset-4"
        >
          Read the technical docs
        </a>
      </div>
      <p className="m-0 mt-14 max-w-[70ch] text-[13px] leading-[1.5] text-muted">
        Example names and amounts on this page are illustrative. ALONQ is not audited; don&apos;t deposit funds you
        can&apos;t afford to lose. Stock Tokens aren&apos;t available to U.S. persons or residents of other restricted
        jurisdictions.
      </p>
    </section>
  );
}
