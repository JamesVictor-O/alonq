import { db, publicClients } from "ponder:api";
import { mark, trade, untrackedPool } from "ponder:schema";
import { asc } from "ponder";
import type { Address } from "viem";
// The web app's trader analytics: same types, stats and ranking, so numbers match everywhere.
import { DatasetSource } from "../../../web/src/lib/traders/dataset-source";
import type { Dataset, PriceBook, Trade, TraderRecord } from "../../../web/src/lib/traders/types";
import { markets, rankingsChain } from "../../lib/markets";
import { isContractCode } from "../../lib/pricing";
import { ensName, refreshEns } from "./ens";

const REFRESH_MS = Number(process.env.DATASET_REFRESH_MS ?? 60_000);
const CODE_BATCH = 50;

/** Wallet bytecode is checked at the latest block (the public RPC keeps no history) and cached. */
const contractCache = new Map<string, boolean>();
let checking: Promise<void> | null = null;

/**
 * Checks wallets' bytecode in the background, like ENS names: thousands of getCode calls against a
 * rate-limited RPC took a cold snapshot past the web app's 20s timeout. Results show up on a later rebuild;
 * until then a wallet counts as a person's. Failed lookups aren't cached, so they're retried next time.
 */
function checkContracts(addresses: Address[]): void {
  if (checking) return;
  const todo = addresses.filter((a) => !contractCache.has(a.toLowerCase()));
  if (todo.length === 0) return;
  const client = publicClients[rankingsChain];
  if (!client) return;
  checking = (async () => {
    for (let i = 0; i < todo.length; i += CODE_BATCH) {
      const chunk = todo.slice(i, i + CODE_BATCH);
      const codes = await Promise.all(chunk.map((address) => client.getCode({ address }).catch(() => null)));
      chunk.forEach((a, k) => {
        if (codes[k] !== null) contractCache.set(a.toLowerCase(), isContractCode(codes[k]));
      });
    }
  })()
    .catch(() => {})
    .finally(() => (checking = null));
}

export interface Snapshot {
  source: DatasetSource;
  builtAt: number;
  trades: number;
  wallets: number;
  firstTradeAt: number | null;
}

async function build(): Promise<Snapshot> {
  const [rows, marks] = await Promise.all([db.select().from(trade).orderBy(asc(trade.time)), db.select().from(mark).orderBy(asc(mark.hour))]);
  const byWallet = new Map<Address, Trade[]>();
  for (const r of rows) {
    const list = byWallet.get(r.trader as Address) ?? [];
    list.push({
      tx: r.tx,
      logIndex: r.logIndex,
      block: Number(r.block),
      time: r.time,
      ticker: r.ticker,
      side: r.side as Trade["side"],
      qty: r.qty,
      price: r.price,
      usd: r.usd,
      poolLiquidityUsd: r.poolLiquidityUsd,
      nextBlockPrice: r.nextBlockPrice,
      midPrice: r.midPrice,
    });
    byWallet.set(r.trader as Address, list);
  }
  checkContracts([...byWallet.keys()]); // flags show up on a later rebuild
  refreshEns([...byWallet.keys()]); // names show up on a later rebuild

  const prices: Record<string, Array<[number, number]>> = {};
  for (const m of marks) (prices[m.ticker] ??= []).push([m.hour, m.price]);
  const asOf = Math.max(rows.at(-1)?.time ?? 0, marks.at(-1)?.hour ?? 0, 0) || Math.floor(Date.now() / 1000);

  const traders: TraderRecord[] = [...byWallet].map(([address, trades]) => ({
    address,
    ens: ensName(address),
    claimed: false, // claims (and handles) arrive with the claims service
    followers: 0, // follower counts arrive with the mainnet executor
    isContract: contractCache.get(address.toLowerCase()) ?? false,
    trades,
  }));
  const dataset: Dataset = {
    asOf,
    live: true,
    chainId: markets.chainId, // where these trades happened: Robinhood Chain, or the testnet
    tickers: markets.tokens.filter((t) => prices[t.symbol]).map(({ symbol, name, address }) => ({ symbol, name, address })),
    prices: prices as PriceBook,
    traders,
  };
  const source = new DatasetSource(dataset);
  await source.list({ period: "30d", sort: "fit", limit: 1 }); // warm the default view
  return { source, builtAt: Date.now(), trades: rows.length, wallets: traders.length, firstTradeAt: rows[0]?.time ?? null };
}

let current: Promise<Snapshot> | null = null;
let fresh: Snapshot | null = null;

/** The latest dataset, rebuilt in the background at most every REFRESH_MS (stale-while-revalidate). */
export async function snapshot(): Promise<Snapshot> {
  if (fresh && Date.now() - fresh.builtAt < REFRESH_MS) return fresh;
  if (!current)
    current = build()
      .then((s) => (fresh = s))
      .finally(() => (current = null));
  return fresh ?? current;
}

export const untracked = () => db.select().from(untrackedPool);
