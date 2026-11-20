import { getAddress, isAddress } from "viem";
import type { Address, Dataset, Period, Trade, Trader, TraderRecord } from "./types";
import { MIN_RANK_VOLUME_USD, computeCopyFit, computeStats, curve, flags, holdings, priceAt, sortTrades, windowFor } from "./stats";
import { displayName } from "./names";
import type { ListQuery, ListResult, SortKey, TickerBoard, TraderProfile, TraderSource } from "./source";

const LIMIT = 50;
const SPARK_POINTS = 32;

/** A TraderSource over an in-memory dataset. Results are memoized per wallet and period. */
export class DatasetSource implements TraderSource {
  readonly live: boolean;
  readonly chainId: number;
  readonly asOf: number;
  private readonly byAddress = new Map<string, TraderRecord>();
  private readonly cache = new Map<string, Trader>();

  constructor(private readonly data: Dataset) {
    this.live = data.live;
    this.chainId = data.chainId;
    this.asOf = data.asOf;
    for (const t of data.traders) this.byAddress.set(t.address.toLowerCase(), t);
  }

  tickers() {
    return this.data.tickers;
  }

  private build(record: TraderRecord, period: Period, ticker?: string): Trader {
    const key = `${record.address}:${period}:${ticker ?? ""}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const trades = ticker ? record.trades.filter((t) => t.ticker === ticker) : record.trades;
    const stats = computeStats(trades, this.data.prices, this.asOf, period);
    const fit = computeCopyFit(record.trades, this.data.prices, this.asOf);
    const spark = curve(trades, this.data.prices, stats.from, stats.to, SPARK_POINTS).map((p) => p.leader);
    const trader: Trader = {
      address: record.address,
      name: displayName(record.address, record),
      nameSource: record.handle ? "handle" : record.ens ? "ens" : "nickname",
      handle: record.handle,
      ens: record.ens,
      claimed: record.claimed,
      followers: record.followers,
      stats,
      copyFit: fit.score,
      fit: fit.parts,
      flags: flags(record),
      spark,
    };
    this.cache.set(key, trader);
    return trader;
  }

  private ranked(period: Period, sort: SortKey, q: ListQuery["filters"] = {}, ticker?: string): Trader[] {
    const rows = this.data.traders
      .filter((r) => r.trades.length > 0)
      .filter((r) => !ticker || r.trades.some((t) => t.ticker === ticker))
      .map((r) => this.build(r, period, ticker))
      .filter((t) => t.flags.length === 0)
      .filter((t) => t.stats.volumeUsd >= MIN_RANK_VOLUME_USD)
      .filter((t) => !q.ticker || t.stats.topTickers.includes(q.ticker) || this.traded(t.address, q.ticker))
      .filter((t) => !q.style || t.stats.style === q.style)
      .filter((t) => !q.minHistoryDays || t.stats.historyDays >= q.minHistoryDays)
      .filter((t) => !q.claimedOnly || t.claimed);
    return rows.sort(comparator(sort));
  }

  private traded(address: Address, ticker: string) {
    return this.byAddress.get(address.toLowerCase())?.trades.some((t) => t.ticker === ticker) ?? false;
  }

  private page(all: Trader[], cursor = 0, limit = LIMIT): ListResult {
    const rows = all.slice(cursor, cursor + limit);
    return { rows, firstRank: cursor + 1, total: all.length, nextCursor: cursor + limit < all.length ? cursor + limit : null };
  }

  async list(q: ListQuery): Promise<ListResult> {
    return this.page(this.ranked(q.period, q.sort, q.filters), q.cursor, q.limit);
  }

  async get(address: Address, period: Period = "30d"): Promise<TraderProfile> {
    const record = this.byAddress.get(address.toLowerCase()) ?? { address: getAddress(address), claimed: false, followers: 0, isContract: false, trades: [] };
    const trader = this.build(record, period);
    const { from, to } = windowFor(period, this.asOf, trader.stats.firstTradeAt);
    return {
      trader,
      indexed: record.trades.length > 0,
      trades: sortTrades(record.trades).reverse(),
      holdings: holdings(record.trades, this.data.prices, this.asOf),
      curve: record.trades.length ? curve(record.trades, this.data.prices, from, to) : [],
    };
  }

  async byTicker(symbol: string, q: Omit<ListQuery, "sort">): Promise<TickerBoard | null> {
    const ticker = this.data.tickers.find((t) => t.symbol.toLowerCase() === symbol.toLowerCase());
    if (!ticker) return null;
    const all = this.ranked(q.period, "pnl", { ...q.filters, ticker: undefined }, ticker.symbol);
    return { ...this.page(all, q.cursor, q.limit), ticker, price: priceAt(this.data.prices, ticker.symbol, this.asOf) };
  }

  async search(query: string): Promise<Trader[]> {
    const q = query.trim().replace(/^@/, "").toLowerCase();
    if (!q) return [];
    if (isAddress(query.trim())) {
      const r = this.byAddress.get(query.trim().toLowerCase());
      return r ? [this.build(r, "30d")] : [];
    }
    return this.data.traders
      .filter((r) => r.trades.length > 0)
      .map((r) => this.build(r, "30d"))
      .filter(
        (t) =>
          t.handle?.toLowerCase().startsWith(q) ||
          t.ens?.toLowerCase().startsWith(q) ||
          t.name.toLowerCase().includes(q) ||
          t.address.toLowerCase().startsWith(q),
      )
      .slice(0, 10);
  }

  async suggestions(count: number, minHistoryDays: number): Promise<Trader[]> {
    return this.ranked("30d", "fit", { minHistoryDays }).slice(0, count);
  }

  /** Raw trades, for the indexer's checks and tests. */
  records(): readonly TraderRecord[] {
    return this.data.traders;
  }
}

function comparator(sort: SortKey) {
  const key = (t: Trader): number => {
    switch (sort) {
      case "fit":
        return t.copyFit;
      case "copied":
        return t.stats.copiedPnlPct;
      case "pnl":
        return t.stats.pnlPct;
      case "winrate":
        return t.stats.winRate ?? -1;
      case "drawdown":
        return -t.stats.maxDrawdown;
      case "followers":
        return t.followers;
    }
  };
  // Ties: Copy fit, then address, so the order is stable.
  return (a: Trader, b: Trader) => key(b) - key(a) || b.copyFit - a.copyFit || a.address.localeCompare(b.address);
}

export type { Trade };
