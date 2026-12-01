import { Hono } from "hono";
import { getAddress, isAddress } from "viem";
import { db } from "ponder:api";
import schema from "ponder:schema";
import { decodeCheckpoint, graphql, sql } from "ponder";
import { vaults } from "../../lib/vaults";
import { PERIODS, type Period, type Style } from "../../../web/src/lib/traders/types";
import { SORTS, type SortKey } from "../../../web/src/lib/traders/source";
import { snapshot, untracked } from "./dataset";
import { lookupEns } from "./ens";
import { copyLatency, executionHealth, lastLeaderTrade, vaultActivityFor } from "./vaults";
import { markets } from "../../lib/markets";

/**
 * The trader API the web app's IndexerSource calls. Routes mirror TraderSource; bodies are its return types.
 * GraphQL over the raw tables is at /graphql for anything else.
 */
const app = new Hono();

const period = (v: string | undefined): Period => (PERIODS.includes(v as Period) ? (v as Period) : "30d");
const sort = (v: string | undefined): SortKey => (SORTS.some((s) => s.key === v) ? (v as SortKey) : "fit");
const int = (v: string | undefined, d: number, max = 200) => Math.min(max, Math.max(0, Number.parseInt(v ?? "", 10) || d));
const STYLES: Style[] = ["Day", "Swing", "Position"];

app.use("/graphql", graphql({ db, schema }));

app.get("/meta", async (c) => {
  const s = await snapshot();
  return c.json({
    asOf: s.source.asOf,
    chainId: s.source.chainId,
    live: s.source.live,
    tickers: s.source.tickers(),
    trades: s.trades,
    wallets: s.wallets,
    firstTradeAt: s.firstTradeAt,
    builtAt: s.builtAt,
  });
});

app.get("/traders", async (c) => {
  const q = c.req.query();
  const s = await snapshot();
  return c.json(
    await s.source.list({
      period: period(q.period),
      sort: sort(q.sort),
      filters: {
        ticker: q.ticker?.toUpperCase() || undefined,
        style: STYLES.includes(q.style as Style) ? (q.style as Style) : undefined,
        minHistoryDays: int(q.minHistory, 0, 10_000) || undefined,
        claimedOnly: q.claimed === "1" || undefined,
      },
      cursor: int(q.cursor, 0, 1_000_000),
      limit: int(q.limit, 50),
    }),
  );
});

app.get("/traders/:address", async (c) => {
  const a = c.req.param("address");
  if (!isAddress(a, { strict: false })) return c.json({ error: "Not an address" }, 400);
  const s = await snapshot();
  const profile = await s.source.get(getAddress(a), period(c.req.query("period")));
  // Wallets the dataset hasn't named yet (new, or not trading Stock Tokens) still get their ENS name.
  if (profile.trader.nameSource === "nickname") {
    const ens = await lookupEns(profile.trader.address);
    if (ens) profile.trader = { ...profile.trader, ens, name: ens, nameSource: "ens" };
  }
  return c.json(profile);
});

app.get("/stocks/:symbol", async (c) => {
  const q = c.req.query();
  const s = await snapshot();
  const board = await s.source.byTicker(c.req.param("symbol"), { period: period(q.period), cursor: int(q.cursor, 0, 1_000_000), limit: int(q.limit, 50) });
  return board ? c.json(board) : c.json({ error: "Unknown stock" }, 404);
});

app.get("/search", async (c) => {
  const s = await snapshot();
  return c.json(await s.source.search(c.req.query("q") ?? ""));
});

app.get("/suggestions", async (c) => {
  const s = await snapshot();
  return c.json(await s.source.suggestions(int(c.req.query("count"), 3, 10), int(c.req.query("minHistoryDays"), 60, 10_000)));
});

/** Indexing health (/health is Ponder's own): data age, and Stock Token pools created since the market sync that aren't indexed. */
app.get("/markets/health", async (c) => {
  const s = await snapshot();
  const pools = await untracked();
  return c.json({
    asOf: s.source.asOf,
    lagSeconds: Math.max(0, Math.floor(Date.now() / 1000) - s.source.asOf),
    marketsSyncedAt: markets.generatedAt,
    trackedPools: markets.pools.length,
    untrackedPools: pools.map((p) => ({ ...p, block: p.block.toString() })),
    hint: pools.length ? "Run `pnpm --filter indexer sync-markets` to start indexing these pools." : undefined,
  });
});

/** Copy activity for some vaults: ?addresses=0x…,0x… (at most 50). */
app.get("/vaults/activity", async (c) => {
  const list = (c.req.query("addresses") ?? "")
    .split(",")
    .map((a) => a.trim())
    .filter((a) => isAddress(a, { strict: false }))
    .slice(0, 50)
    .map((a) => a.toLowerCase() as `0x${string}`);
  return c.json(await vaultActivityFor(list));
});

/** Median copy latency over the last 7 days, from Copied events. */
app.get("/vaults/latency", async (c) => c.json(await copyLatency(7)));

/**
 * The block time a chain is indexed through, from Ponder's own checkpoint table: how current that chain's tables
 * are. Null if it can't be read.
 */
async function indexedThrough(chain: string): Promise<number | null> {
  try {
    const res = (await db.execute(sql`SELECT latest_checkpoint FROM _ponder_checkpoint WHERE chain_name = ${chain}`)) as unknown as
      | { rows?: { latest_checkpoint: string }[] }
      | { latest_checkpoint: string }[];
    const row = Array.isArray(res) ? res[0] : res.rows?.[0];
    return row ? Number(decodeCheckpoint(row.latest_checkpoint).blockTimestamp) : null;
  } catch {
    return null;
  }
}

/**
 * The copy engine's recent callbacks, for the automation health view. `indexedThrough` is how current the vaults'
 * chain is (where the executor's callbacks land), not the Robinhood swap data behind the rankings.
 */
app.get("/health/execution", async (c) => {
  return c.json({ indexedThrough: await indexedThrough(vaults.chain), ...(await executionHealth()) });
});

/** When a leader last traded a Stock Token (unix seconds), or null. */
app.get("/leaders/:address/last", async (c) => {
  const a = c.req.param("address");
  if (!isAddress(a, { strict: false })) return c.json({ error: "Not an address" }, 400);
  return c.json({ lastTradeAt: await lastLeaderTrade(a.toLowerCase() as `0x${string}`) });
});

export default app;
