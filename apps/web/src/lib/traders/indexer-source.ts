import type { Address, Period, TickerInfo, Trader } from "./types";
import type { ListQuery, ListResult, TickerBoard, TraderProfile, TraderSource } from "./source";

/** Where the indexer (apps/indexer, Ponder) serves its trader API. */
export const INDEXER_URL = (process.env.INDEXER_URL ?? "http://localhost:42069").replace(/\/$/, "");

/** Short in-process cache: the indexer rebuilds its rankings about once a minute anyway. */
const TTL_MS = 30_000;
const cache = new Map<string, { at: number; body: Promise<unknown> }>();

/** How long the indexer gets to answer before the page shows its error card instead of loading forever. */
const TIMEOUT_MS = 12_000;

/** The indexer didn't answer: one clear line in the logs and the error page, not a fetch stack trace. */
export class IndexerUnavailableError extends Error {
  constructor(cause: unknown) {
    const slow = cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError");
    super(
      slow
        ? `The trader indexer at ${INDEXER_URL} took longer than ${TIMEOUT_MS / 1000}s to answer. It may still be building its first snapshot; try again shortly.`
        : `The trader indexer isn't reachable at ${INDEXER_URL}. Start it with \`pnpm indexer\` (or set INDEXER_URL).`,
      { cause },
    );
    this.name = "IndexerUnavailableError";
  }
}

async function get<T>(path: string, { allow404 = false } = {}): Promise<T | null> {
  const hit = cache.get(path);
  // performance.now(): a monotonic timer for cache age, and allowed while Next.js prerenders (Date.now() isn't).
  if (hit && performance.now() - hit.at < TTL_MS) return hit.body as Promise<T | null>;
  const body = (async () => {
    const res = await fetch(`${INDEXER_URL}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(
      (e: unknown) => {
        throw new IndexerUnavailableError(e);
      },
    );
    if (allow404 && res.status === 404) return null;
    if (!res.ok) throw new Error(`Indexer ${path} answered ${res.status}`);
    return (await res.json()) as T;
  })();
  cache.set(path, { at: performance.now(), body });
  body.catch(() => cache.delete(path)); // don't cache failures
  return body;
}

const qs = (o: Record<string, string | number | boolean | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== false && v !== "") p.set(k, v === true ? "1" : String(v));
  return p.size ? `?${p}` : "";
};

interface Meta {
  asOf: number;
  chainId: number;
  live: boolean;
  tickers: TickerInfo[];
}

/** Real Robinhood Chain traders, from the indexer's API. Same interface (and stats code) as the fixtures. */
export class IndexerSource implements TraderSource {
  private constructor(private readonly meta: Meta) {}

  static async connect(): Promise<IndexerSource> {
    const meta = await get<Meta>("/meta");
    return new IndexerSource(meta!);
  }

  get live() {
    return this.meta.live;
  }
  get chainId() {
    return this.meta.chainId;
  }
  get asOf() {
    return this.meta.asOf;
  }
  tickers() {
    return this.meta.tickers;
  }

  async list(q: ListQuery): Promise<ListResult> {
    const f = q.filters ?? {};
    return (await get<ListResult>(
      `/traders${qs({ period: q.period, sort: q.sort, ticker: f.ticker, style: f.style, minHistory: f.minHistoryDays, claimed: f.claimedOnly, cursor: q.cursor, limit: q.limit })}`,
    ))!;
  }

  async get(address: Address, period: Period = "30d"): Promise<TraderProfile> {
    return (await get<TraderProfile>(`/traders/${address}${qs({ period })}`))!;
  }

  async byTicker(symbol: string, q: Omit<ListQuery, "sort">): Promise<TickerBoard | null> {
    return get<TickerBoard>(`/stocks/${encodeURIComponent(symbol)}${qs({ period: q.period, cursor: q.cursor, limit: q.limit })}`, { allow404: true });
  }

  async search(query: string): Promise<Trader[]> {
    return (await get<Trader[]>(`/search${qs({ q: query })}`)) ?? [];
  }

  async suggestions(count: number, minHistoryDays: number): Promise<Trader[]> {
    return (await get<Trader[]>(`/suggestions${qs({ count, minHistoryDays })}`)) ?? [];
  }
}
