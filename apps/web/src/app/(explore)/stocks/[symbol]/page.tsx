import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DemoLabel } from "@/components/traders/demo-label";
import { BoardControls } from "@/components/traders/board-controls";
import { BoardEmpty, BoardLoader } from "@/components/traders/board-states";
import { HowWeCalculate } from "@/components/traders/how-we-calculate";
import { Leaderboard } from "@/components/traders/leaderboard";
import { parseBoardParams, type SearchParams } from "@/components/traders/params";
import { toRow } from "@/components/traders/rows";
import { getTraderSource } from "@/lib/traders";
import { usdPrice } from "@/lib/traders/format";

type Props = { params: Promise<{ symbol: string }>; searchParams: Promise<SearchParams> };
const PERIOD_WORDS = { "7d": "7 days", "30d": "30 days", "90d": "90 days", all: "all time" } as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params;
  return { title: `Best at ${symbol.toUpperCase()}` };
}

export default function StockPage({ params, searchParams }: Props) {
  return (
    <div className="mx-auto max-w-[1180px]">
      <Suspense fallback={<BoardLoader label="Loading the board" />}>
        <StockBoard params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function StockBoard({ params, searchParams }: Props) {
  const [{ symbol }, sp] = await Promise.all([params, searchParams]);
  const p = parseBoardParams(sp);
  const source = await getTraderSource();
  const board = await source.byTicker(symbol, { period: p.period, limit: 50 });
  if (!board) notFound();
  const { ticker } = board;
  return (
    <>
      <header className="mb-7 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <div>
          <nav aria-label="Breadcrumb" className="mb-2 flex items-center gap-2 text-[14px] text-muted">
            <Link href="/traders" className="underline-offset-4 hover:text-forest hover:underline">
              Find traders
            </Link>
            <span aria-hidden="true">/</span> <span className="text-forest">{ticker.symbol}</span>
          </nav>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Best at {ticker.symbol}</h1>
            <DemoLabel />
          </div>
          <p className="m-0 mt-1 max-w-[62ch] text-[15px] text-muted">Traders ranked by their PnL on {ticker.name} alone. Copy fit still reflects everything they trade.</p>
        </div>
        <dl className="m-0 flex gap-4">
          <div className="rounded-[20px] bg-card px-5 py-4">
            <dt className="text-[13px] text-muted">Token</dt>
            <dd className="m-0 mt-1 text-[16px] font-semibold">{ticker.name}</dd>
          </div>
          {board.price !== null && (
            <div className="rounded-[20px] bg-card px-5 py-4">
              <dt className="text-[13px] text-muted">Price</dt>
              <dd className="tabular-nums m-0 mt-1 text-[22px] font-semibold">{usdPrice(board.price)}</dd>
            </div>
          )}
        </dl>
      </header>
      <div className="mb-6">
        <BoardControls tickers={[]} showSort={false} showFilters={false} />
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-[13px] text-muted" aria-live="polite">
          {board.total} trader{board.total === 1 ? "" : "s"} · PnL on {ticker.symbol} · {PERIOD_WORDS[p.period]}
        </p>
        <HowWeCalculate />
      </div>
      {board.total === 0 ? (
        <BoardEmpty resetHref={`/stocks/${ticker.symbol}`} />
      ) : (
        <Leaderboard
          rows={board.rows.map(toRow)}
          firstRank={board.firstRank}
          period={p.period}
          pnlLabel={`${ticker.symbol} PnL`}
          caption={`Traders ranked by PnL on ${ticker.symbol}, ${PERIOD_WORDS[p.period]}`}
        />
      )}
    </>
  );
}
