import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { robinhood } from "viem/chains";
import { twMerge } from "tailwind-merge";
import { DemoLabel } from "@/components/traders/demo-label";
import { BoardLoader } from "@/components/traders/board-states";
import { HowWeCalculate } from "@/components/traders/how-we-calculate";
import { CountUp } from "@/components/traders/count-up";
import { EquityChart } from "@/components/traders/equity-chart";
import { CopyAddress } from "@/components/traders/copy-address";
import { ClaimWallet } from "@/components/traders/claim-wallet";
import { CopyEntry } from "@/components/copy/copy-entry";
import type { LeaderSummary } from "@/components/copy/copy-panel";
import { medianUsd } from "@/lib/copy/rules";
import type { SearchParams } from "@/components/traders/params";
import { getTraderSource } from "@/lib/traders";
import { walletName } from "@/lib/traders/names";
import { riskNotes } from "@/lib/traders/risk";
import { realizedByTrade } from "@/lib/traders/stats";
import { count, date, dateTime, hold, qty, signedUsd, tone, usd, usdPrice } from "@/lib/traders/format";
import { PERIODS, type Address, type Period } from "@/lib/traders/types";
import type { TraderProfile } from "@/lib/traders/source";

type Props = { params: Promise<{ address: string }>; searchParams: Promise<SearchParams> };

const EXPLORER = robinhood.blockExplorers.default.url;
const PAGE_SIZE = 20;
const PERIOD_WORDS = { "7d": "7 days", "30d": "30 days", "90d": "90 days", all: "all time" } as const;
const SEGMENTS = ["bg-forest", "bg-plum", "bg-lilac", "bg-volt", "bg-butter", "bg-mist"];
const AVATARS = ["bg-volt", "bg-lilac", "bg-butter", "bg-mist"];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  return { title: isAddress(address) ? walletName(getAddress(address)) : "Trader" };
}

export default function TraderPage({ params, searchParams }: Props) {
  return (
    <div className="mx-auto max-w-[1180px]">
      <Suspense fallback={<BoardLoader rows={6} label="Loading trader" />}>
        <Profile params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Profile({ params, searchParams }: Props) {
  const [{ address: raw }, sp] = await Promise.all([params, searchParams]);
  if (!isAddress(raw, { strict: false })) notFound();
  const address = getAddress(raw) as Address;
  const period: Period = PERIODS.includes(sp.period as Period) ? (sp.period as Period) : "30d";
  const page = Math.max(1, Number(sp.page) || 1);
  const source = await getTraderSource();
  const profile = await source.get(address, period);
  const { trader: t, indexed } = profile;
  const s = t.stats;
  const live = source.live;

  return (
    <article className="flex flex-col gap-6">
      <nav data-anim="head" aria-label="Breadcrumb" className="mb-2 flex items-center gap-2 text-[14px] text-muted -mb-3">
        <Link href="/traders" className="underline-offset-4 hover:text-forest hover:underline">
          Find traders
        </Link>
        <span aria-hidden="true">/</span> <span className="text-forest">{t.name}</span>
      </nav>
      <header data-anim="card" className="flex flex-col gap-6 rounded-[24px] bg-card p-5 sm:p-7 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 gap-4">
          <span aria-hidden="true" className={twMerge("grid size-14 shrink-0 place-items-center rounded-2xl text-[22px] font-semibold", AVATARS[parseInt(address.slice(2, 4), 16) % AVATARS.length])}>
            {t.name.replace(/^@/, "").slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="m-0 text-[30px] font-semibold tracking-[-0.015em]">{t.name}</h1>
            {t.claimed && <span className="rounded-full bg-lilac/40 px-2.5 py-0.5 text-[12px] font-medium text-plum">Claimed</span>}
            <DemoLabel />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span className="break-all font-mono text-[13px] text-muted">{address}</span>
            <CopyAddress address={address} />
            {live && (
              <a href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer" className="text-[13px] font-medium underline underline-offset-4">
                Explorer
              </a>
            )}
          </div>
          <dl className="m-0 mt-4 flex flex-wrap gap-x-8 gap-y-2 text-[14.5px]">
            <Meta label="Followers" value={count(t.followers)} />
            <Meta label="Active since" value={s.firstTradeAt ? date(s.firstTradeAt) : "—"} />
            {s.style && <Meta label="Style" value={s.style} />}
          </dl>
          </div>
        </div>
        <div className="flex flex-col items-start gap-3 xl:items-end">
          {t.flags.length === 0 && <CopyEntry leader={await leaderSummary(profile, address, period)} />}
          <ClaimWallet address={address} claimed={t.claimed} />
        </div>
      </header>

      {t.flags.length > 0 && (
        <section data-anim="card" role="note" aria-labelledby="flags-title" className="rounded-[24px] border border-persimmon/50 bg-card p-6 sm:p-8">
          <h2 id="flags-title" className="m-0 mb-3 text-[19px] font-semibold">
            Left out of rankings
          </h2>
          <p className="m-0 mb-3 text-[15px] text-body">You can still look at this wallet, but we don&apos;t rank it or suggest copying it:</p>
          <ul className="m-0 flex flex-col gap-2 pl-5 text-[15px]">
            {t.flags.map((f) => (
              <li key={f.kind}>{f.reason}</li>
            ))}
          </ul>
        </section>
      )}

      {!indexed ? (
        <section data-anim="card" className="rounded-[24px] bg-card px-6 py-14 text-center">
          <p className="m-0 text-[22px] font-semibold">No Stock Token trades yet</p>
          <p className="m-0 mx-auto mt-2 max-w-[52ch] text-[15px] text-body">
            We haven&apos;t seen this wallet trade a Stock Token on Robinhood Chain. Once it does, its numbers show up here.
          </p>
          <Link href="/traders" className="mt-6 inline-flex h-11 items-center rounded-2xl border border-hairline bg-card px-5 text-[14.5px] font-semibold hover:border-forest">
            Browse traders
          </Link>
        </section>
      ) : (
        <>
          <KeyNumbers profile={profile} />
          <ChartSection profile={profile} address={address} period={period} />
          <div className="grid gap-6 xl:grid-cols-2">
            <WhyScore profile={profile} />
            <RiskNotes profile={profile} />
          </div>
          <Holdings profile={profile} />
          <History profile={profile} address={address} period={period} page={page} live={live} />
        </>
      )}

      <footer className="border-t border-hairline pt-6 text-[13.5px] leading-relaxed text-muted">
        Past performance doesn&apos;t predict future results, and nothing here is financial advice. Stock Tokens aren&apos;t
        available to US persons and are restricted in some other jurisdictions.
      </footer>
    </article>
  );
}

/** What the copy panel shows about this trader: its header numbers and the median trade for live examples. */
async function leaderSummary(profile: TraderProfile, address: Address, period: Period): Promise<LeaderSummary> {
  const { trader: t, indexed } = profile;
  const p30 = period === "30d" ? profile : await (await getTraderSource()).get(address, "30d");
  const copied30d = p30.trader.stats.copiedPnlPct;
  const since = p30.trader.stats.to - 30 * 86_400;
  return {
    address,
    name: t.name,
    handle: t.handle,
    copyFit: indexed ? t.copyFit : null,
    copiedPnlPct30d: indexed ? copied30d : null,
    riskNotes: indexed ? riskNotes(t.stats, profile.holdings, profile.trades.length).length : 0,
    medianTradeUsd: medianUsd(profile.trades.map((tr) => tr.usd)),
    topTicker: t.stats.topTickers[0] ?? null,
    // The last 30 days, for "about N of their trades would have been copied" (lib/copy/estimate.ts).
    recentTrades: p30.trades
      .filter((tr) => tr.time >= since)
      .map((tr) => ({ time: tr.time, ticker: tr.ticker, side: tr.side, qty: tr.qty, usd: tr.usd })),
  };
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="tabular-nums m-0">{value}</dd>
    </div>
  );
}

function Card({ title, id, children, aside, className }: { title: string; id: string; children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <section data-anim="card" aria-labelledby={id} className={twMerge("rounded-[24px] bg-card p-6 sm:p-8", className)}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="m-0 text-[19px] font-semibold">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function KeyNumbers({ profile }: { profile: TraderProfile }) {
  const { trader: t } = profile;
  const s = t.stats;
  // 2px forest gaps between cells. Copy fit spans two columns until the 7-column row: 2 + 6, 2 + 2 | 4, then 7.
  const cell = "flex flex-col gap-2 rounded-[20px] bg-card p-5";
  const label = "text-[13px] text-muted";
  const big = "tabular-nums text-[24px] font-semibold leading-none tracking-[-0.01em]";
  return (
    <section aria-label={`Key numbers, ${PERIOD_WORDS[s.period]}`} className="grid grid-cols-2 gap-4 sm:grid-cols-4 2xl:grid-cols-7">
      {/* Volt says "good": only from 70. Below that, the plain card with the score in forest. */}
      <div data-anim="card" className={twMerge(cell, "col-span-2 2xl:col-span-1", t.copyFit >= 70 ? "bg-volt/70" : "border-2 border-forest")}>
        <span className={label}>Copy fit</span>
        <CountUp value={t.copyFit} className={twMerge(big, "text-forest")} />
      </div>
      <div data-anim="card" className={cell}>
        <span className={label}>PnL</span>
        <CountUp value={s.pnlPct * 100} decimals={1} suffix="%" signed className={twMerge(big, tone(s.pnlPct))} />
        <span className="tabular-nums text-[13px] text-muted">{signedUsd(s.pnlUsd)}</span>
      </div>
      <div data-anim="card" className={cell}>
        <span className={label}>Copied PnL</span>
        <CountUp value={s.copiedPnlPct * 100} decimals={1} suffix="%" signed className={twMerge(big, tone(s.copiedPnlPct))} />
        <span className="tabular-nums text-[13px] text-muted">{s.copySkipped > 0 ? `${s.copySkipped} skipped` : "none skipped"}</span>
      </div>
      <div data-anim="card" className={cell}>
        <span className={label}>Win rate</span>
        {s.winRate === null ? (
          <span className="text-[15px] leading-snug text-muted">Too few closed trades</span>
        ) : (
          <CountUp value={s.winRate * 100} suffix="%" className={big} />
        )}
        <span className="tabular-nums text-[13px] text-muted">{s.closedPositions} closed</span>
      </div>
      <div data-anim="card" className={cell}>
        <span className={label}>Max drawdown</span>
        <CountUp value={-s.maxDrawdown * 100} decimals={1} suffix="%" className={big} />
      </div>
      <div data-anim="card" className={cell}>
        <span className={label}>Median hold</span>
        <span className="tabular-nums text-[20px] font-semibold leading-tight">{hold(s.medianHoldSec)}</span>
      </div>
      <div data-anim="card" className={cell}>
        <span className={label}>Trades / week</span>
        <CountUp value={s.tradesPerWeek} decimals={1} className={big} />
      </div>
    </section>
  );
}

function ChartSection({ profile, address, period }: { profile: TraderProfile; address: string; period: Period }) {
  const s = profile.trader.stats;
  const last = profile.curve.at(-1);
  return (
    <Card
      title="Leader vs. copier"
      id="chart-title"
      aside={
        <nav aria-label="Chart period" className="flex rounded-2xl bg-canvas p-1">
          {PERIODS.map((p) => (
            <Link
              key={p}
              href={`/traders/${address}${p === "30d" ? "" : `?period=${p}`}`}
              scroll={false}
              aria-current={p === period ? "page" : undefined}
              className={twMerge("inline-flex h-9 min-w-14 items-center justify-center rounded-xl px-3 text-[14px] font-medium", p === period ? "bg-forest text-volt" : "text-body hover:bg-card")}
            >
              {p === "all" ? "All" : p.toUpperCase()}
            </Link>
          ))}
        </nav>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px]">
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="h-[3px] w-6 bg-forest" /> This trader {last && <span className={twMerge("tabular-nums", tone(last.leader))}>{signedUsd(last.leader)}</span>}
        </span>
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="h-[3px] w-6 bg-plum" /> A copier, a block behind, 1% weekday / 2% weekend check {last && <span className={twMerge("tabular-nums", tone(last.copier))}>{signedUsd(last.copier)}</span>}
        </span>
        <span className="ml-auto">
          <HowWeCalculate id="how-chart" />
        </span>
      </div>
      <div className="-mx-2 overflow-x-auto px-2">
        <div className="min-w-[560px]">
          <EquityChart
            points={profile.curve}
            label={`PnL over ${PERIOD_WORDS[s.period]}: this trader ${last ? signedUsd(last.leader) : "$0"}, a copier ${last ? signedUsd(last.copier) : "$0"}.`}
          />
        </div>
      </div>
    </Card>
  );
}

function WhyScore({ profile }: { profile: TraderProfile }) {
  const t = profile.trader;
  return (
    <Card title="Why this score" id="why-title" aside={<span className="tabular-nums text-[15px]">{t.copyFit} / 100</span>}>
      <ul className="m-0 flex list-none flex-col gap-5 p-0">
        {t.fit.map((p) => (
          <li key={p.key}>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-medium">{p.label}</span>
              <span className="tabular-nums text-[13px] text-muted">
                {p.points.toFixed(1)} of {p.weight}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-canvas" role="img" aria-label={`${p.label}: ${p.points.toFixed(1)} of ${p.weight} points`}>
              <div data-anim="seg" className="h-full rounded-full bg-forest" style={{ width: `${p.score * 100}%` }} />
            </div>
            <p className="m-0 mt-2 text-[14.5px] text-body">{p.sentence}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function RiskNotes({ profile }: { profile: TraderProfile }) {
  const notes = riskNotes(profile.trader.stats, profile.holdings, profile.trades.length);
  return (
    <Card title="Risk notes" id="risk-title">
      <ul className="m-0 flex flex-col gap-3 pl-5 text-[15px] leading-relaxed">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </Card>
  );
}

function Holdings({ profile }: { profile: TraderProfile }) {
  const rows = profile.holdings;
  const total = rows.reduce((a, r) => a + r.value, 0);
  const shown = rows.slice(0, SEGMENTS.length - 1);
  const other = rows.slice(SEGMENTS.length - 1);
  const segments = [...shown.map((r) => ({ label: r.ticker, share: r.share })), ...(other.length ? [{ label: "Other", share: other.reduce((a, r) => a + r.share, 0) }] : [])];
  return (
    <Card title="Current holdings" id="holdings-title" aside={<span className="tabular-nums text-[15px]">{usd(total)}</span>}>
      {rows.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">Holds no Stock Tokens right now.</p>
      ) : (
        <>
          <div className="mb-6 flex h-5 gap-[3px] overflow-hidden rounded-full bg-canvas p-[2px]" role="img" aria-label={`Allocation: ${segments.map((g) => `${g.label} ${Math.round(g.share * 100)}%`).join(", ")}`}>
            {segments.map((g, i) => (
              <div key={g.label} data-anim="seg" className={twMerge("h-full rounded-full", SEGMENTS[i])} style={{ width: `${g.share * 100}%` }} />
            ))}
          </div>
          <table className="w-full border-collapse text-[14.5px]">
            <caption className="sr-only">Current holdings</caption>
            <thead>
              <tr className="text-[13px] text-muted">
                <th scope="col" className="pb-2 text-left font-normal">Stock</th>
                <th scope="col" className="pb-2 text-right font-normal">Amount</th>
                <th scope="col" className="hidden pb-2 text-right font-normal sm:table-cell">Avg cost</th>
                <th scope="col" className="pb-2 text-right font-normal">Value</th>
                <th scope="col" className="pb-2 text-right font-normal">Share</th>
                <th scope="col" className="hidden pb-2 text-right font-normal sm:table-cell">Unrealized</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.ticker} data-anim="row" className="border-t border-hairline">
                  <td className="py-3">
                    <span className="flex items-center gap-2 font-semibold">
                      <span aria-hidden="true" className={twMerge("h-3 w-5 rounded-full", SEGMENTS[Math.min(i, SEGMENTS.length - 1)])} />
                      <Link href={`/stocks/${r.ticker}`} className="underline-offset-4 hover:underline">
                        {r.ticker}
                      </Link>
                    </span>
                  </td>
                  <td className="tabular-nums py-3 text-right">{qty(r.qty)}</td>
                  <td className="tabular-nums hidden py-3 text-right sm:table-cell">{usdPrice(r.avgCost)}</td>
                  <td className="tabular-nums py-3 text-right">{usd(r.value)}</td>
                  <td className="tabular-nums py-3 text-right">{Math.round(r.share * 100)}%</td>
                  <td className={twMerge("tabular-nums hidden py-3 text-right sm:table-cell", tone(r.unrealizedUsd))}>{signedUsd(r.unrealizedUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}

function History({ profile, address, period, page, live }: { profile: TraderProfile; address: string; period: Period; page: number; live: boolean }) {
  const realized = realizedByTrade(profile.trades);
  const pages = Math.max(1, Math.ceil(profile.trades.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const rows = profile.trades.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const href = (n: number) => {
    const q = new URLSearchParams();
    if (period !== "30d") q.set("period", period);
    if (n > 1) q.set("page", String(n));
    return `/traders/${address}${q.size ? `?${q}` : ""}#history-title`;
  };
  return (
    <Card title="Trade history" id="history-title" aside={<span className="tabular-nums text-[13px] text-muted">{count(profile.trades.length)} trades</span>}>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-[14px]">
          <caption className="sr-only">Trade history, newest first</caption>
          <thead>
            <tr className="text-[13px] text-muted">
              <th scope="col" className="pb-2 text-left font-normal">Time</th>
              <th scope="col" className="pb-2 text-left font-normal">Side</th>
              <th scope="col" className="pb-2 text-left font-normal">Stock</th>
              <th scope="col" className="pb-2 text-right font-normal">Size</th>
              <th scope="col" className="pb-2 text-right font-normal">Price</th>
              <th scope="col" className="pb-2 text-right font-normal">PnL on close</th>
              <th scope="col" className="pb-2 text-right font-normal">Tx</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((tr) => {
              const r = realized.get(`${tr.tx}:${tr.logIndex}`);
              return (
                <tr key={`${tr.tx}:${tr.logIndex}`} data-anim="row" className="border-t border-hairline">
                  <td className="tabular-nums whitespace-nowrap py-3 text-muted">{dateTime(tr.time)}</td>
                  <td className="py-3 text-[13px] font-medium">{tr.side === "buy" ? "Buy" : "Sell"}</td>
                  <td className="py-3 font-semibold">{tr.ticker}</td>
                  <td className="tabular-nums py-3 text-right">{usd(tr.usd)}</td>
                  <td className="tabular-nums py-3 text-right">{usdPrice(tr.price)}</td>
                  <td className={twMerge("tabular-nums py-3 text-right", r === undefined ? "text-muted" : tone(r))}>{r === undefined ? "—" : signedUsd(r)}</td>
                  <td className="py-3 text-right">
                    {live ? (
                      <a href={`${EXPLORER}/tx/${tr.tx}`} target="_blank" rel="noreferrer" className="font-mono text-[12px] underline underline-offset-4">
                        {tr.tx.slice(0, 8)}…
                      </a>
                    ) : (
                      <span className="font-mono text-[12px] text-muted" title="Demo data has no real transactions">
                        demo
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav aria-label="Trade pages" className="mt-5 flex items-center justify-between gap-4">
          {current > 1 ? (
            <Link href={href(current - 1)} scroll={false} className="inline-flex h-10 items-center rounded-2xl border border-hairline bg-card px-4 text-[14px] font-semibold hover:border-forest">
              Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-[13px] text-muted">
            Page {current} of {pages}
          </span>
          {current < pages ? (
            <Link href={href(current + 1)} scroll={false} className="inline-flex h-10 items-center rounded-2xl border border-hairline bg-card px-4 text-[14px] font-semibold hover:border-forest">
              Older
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </Card>
  );
}
