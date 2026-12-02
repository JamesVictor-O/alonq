import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { DemoLabel } from "@/components/traders/demo-label";
import { SearchBox } from "@/components/traders/search-box";
import { BoardControls } from "@/components/traders/board-controls";
import { BoardEmpty, BoardLoader } from "@/components/traders/board-states";
import { HowWeCalculate } from "@/components/traders/how-we-calculate";
import { Leaderboard } from "@/components/traders/leaderboard";
import { StartHere } from "@/components/traders/start-here";
import { isDefaultView, parseBoardParams, type SearchParams } from "@/components/traders/params";
import { toRow } from "@/components/traders/rows";
import { getTraderSource } from "@/lib/traders";
import { SORTS } from "@/lib/traders/source";
import { count } from "@/lib/traders/format";
import { StatCard } from "@/components/app/stat-card";
import { ChartCandlestick, Clock, Gauge, Users } from "lucide-react";

export const metadata: Metadata = {
  title: "Find a trader to follow",
  description: "Browse Robinhood Chain Stock Token traders by how well they copy: copied PnL, drawdown, hold time and more.",
};

const PAGE_SIZE = 20;
const PERIOD_WORDS = { "7d": "7 days", "30d": "30 days", "90d": "90 days", all: "all time" } as const;

export default function TradersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7">
        <div data-anim="head" className="flex flex-wrap items-center gap-3">
          <h1 className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Find a trader to follow</h1>
          <DemoLabel />
        </div>
        <p data-anim="head" className="m-0 mt-1 max-w-[62ch] text-[15px] text-muted">
          Ranked by how well each one copies: what a vault a second behind them would have made, how deep they fall
          and how long they hold.
        </p>
      </div>
      <Suspense fallback={null}>
        <Search searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<BoardLoader />}>
        <Board searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Search({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : undefined;
  // The top bar's search does this on larger screens; phones get the box here. Misses come back with a note.
  return (
    <>
      {sp.notfound === "1" && (
        <p role="alert" className="m-0 mb-6 rounded-2xl bg-persimmon/10 px-5 py-4 text-[15px] text-persimmon-ink">
          No trader found for &ldquo;{q}&rdquo;. Try a full 0x address, an ENS name or a claimed @handle.
        </p>
      )}
      <div className="mb-6 sm:hidden">
        <SearchBox defaultValue={q} />
      </div>
    </>
  );
}

async function Board({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  // q and notfound belong to the search box, not the board.
  const boardSp = Object.fromEntries(Object.entries(sp).filter(([k]) => k !== "q" && k !== "notfound"));
  const p = parseBoardParams(boardSp);
  const source = await getTraderSource();
  const [result, suggestions, best] = await Promise.all([
    source.list({ period: p.period, sort: p.sort, filters: p.filters, cursor: (p.page - 1) * PAGE_SIZE, limit: PAGE_SIZE }),
    isDefaultView(boardSp) ? source.suggestions(3, 60) : Promise.resolve([]),
    source.list({ period: p.period, sort: "fit", limit: 1 }),
  ]);
  const top = best.rows[0];
  const sortLabel = SORTS.find((s) => s.key === p.sort)?.label ?? "Copy fit";
  // The indexer ranks the testnet's traders when ALONQ runs on the testnet (Base Sepolia, 84532).
  const testnetData = source.chainId === 84_532;
  const pageHref = (n: number) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(boardSp)) if (typeof v === "string" && k !== "page") next.set(k, v);
    if (n > 1) next.set("page", String(n));
    return `/traders${next.size ? `?${next}` : ""}`;
  };

  return (
    <>
      <section aria-label="At a glance" className="mb-8 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard icon={Users} label="Traders ranked" value={count(best.total)} note={PERIOD_WORDS[p.period]} />
        <StatCard icon={Gauge} label="Best Copy fit" value={top ? `${top.copyFit}` : "—"} note={top?.name} />
        <StatCard icon={ChartCandlestick} label="Stocks traded" value={count(source.tickers().length)} note={testnetData ? "Test Stock Tokens" : "Robinhood Stock Tokens"} />
        <StatCard icon={Clock} label="Data updated" value={ago(source.asOf)} note={!source.live ? "Demo data" : testnetData ? "Base Sepolia testnet" : "Robinhood Chain"} count={false} />
      </section>
      <StartHere traders={suggestions} />
      <section aria-labelledby="board-title">
        <div className="mb-6 flex flex-col gap-6">
          <h2 id="board-title" className="m-0 text-[22px] font-semibold">
            All traders
          </h2>
          <BoardControls tickers={source.tickers().map((t) => t.symbol)} />
        </div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-[13px] text-muted" aria-live="polite">
            {result.total} trader{result.total === 1 ? "" : "s"} · {sortLabel} · {PERIOD_WORDS[p.period]}
          </p>
          <HowWeCalculate />
        </div>
        {result.total === 0 ? (
          <BoardEmpty />
        ) : (
          <Leaderboard
            rows={result.rows.map(toRow)}
            firstRank={result.firstRank}
            period={p.period}
            caption={`Traders ranked by ${sortLabel}, ${PERIOD_WORDS[p.period]}`}
          />
        )}
        {result.total > PAGE_SIZE && (
          <nav aria-label="Pages" className="mt-6 flex items-center justify-between gap-4">
            {p.page > 1 ? (
              <Link href={pageHref(p.page - 1)} className="inline-flex h-11 items-center rounded-2xl border border-hairline bg-card px-5 text-[14.5px] font-semibold hover:border-forest">
                Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="text-[13px] text-muted">
              Page {p.page} of {Math.ceil(result.total / PAGE_SIZE)}
            </span>
            {result.nextCursor !== null ? (
              <Link href={pageHref(p.page + 1)} className="inline-flex h-11 items-center rounded-2xl border border-hairline bg-card px-5 text-[14.5px] font-semibold hover:border-forest">
                Next
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
    </>
  );
}

/** "2 min ago": rendered per request (inside the board's Suspense, after the source's connection()). */
function ago(t: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - t);
  if (s < 60) return "Just now";
  if (s < 3_600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3_600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}
