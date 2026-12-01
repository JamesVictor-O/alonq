/**
 * Writes contracts/test/fixtures/robinhood-trades.json: real Robinhood Chain transactions that swapped a Stock Token
 * in a Uniswap v4 pool, with the logs the copy engine sees (the token's Transfers and the PoolManager's Swaps, in
 * order) and the ground truth from balance changes alone: the trader is the address (not the PoolManager) whose
 * balance of the token changed most, the direction and amount are that change. Nothing here uses the copy engine's
 * rule, so test/TradeReplay.t.sol can check the rule against it.
 *
 *   pnpm trade-fixtures              # the last 60,000 blocks, up to 40 transactions
 *   BLOCKS=200000 MAX=60 pnpm trade-fixtures
 *
 * Env: ROBINHOOD_RPC (default: the public RPC).
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";

const RPC = process.env.ROBINHOOD_RPC ?? "https://rpc.mainnet.chain.robinhood.com";
const BLOCKS = Number(process.env.BLOCKS ?? 60_000);
const MAX = Number(process.env.MAX ?? 40);
const SWAP = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

type Log = { address: string; topics: string[]; data: string; logIndex: string; transactionHash: string; blockNumber: string };
type Pool = { id: string; token: string; tokenIs0: boolean; symbol: string };

const poolsFile = JSON.parse(readFileSync("contracts/config/robinhood-pools.json", "utf8")) as { poolManager: string; pools: Pool[] };
const PM = poolsFile.poolManager.toLowerCase();
const byId = new Map(poolsFile.pools.map((p) => [p.id.toLowerCase(), p]));

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "curl/8" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(60_000),
      });
      const body = (await res.json()) as { result?: T; error?: { message: string } };
      if (body.result === undefined) throw new Error(body.error?.message ?? "no result");
      return body.result;
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

const addr = (topic: string) => `0x${topic.slice(-40)}`.toLowerCase();

const head = parseInt(await rpc<string>("eth_blockNumber", []), 16);
const ids = [...byId.keys()];
const swaps: Log[] = [];
for (let from = head - BLOCKS; from < head; from += 20_000) {
  const to = Math.min(from + 19_999, head);
  for (let i = 0; i < ids.length; i += 60) {
    swaps.push(...(await rpc<Log[]>("eth_getLogs", [{ address: PM, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [SWAP, ids.slice(i, i + 60)] }])));
  }
}
const txs = [...new Set(swaps.map((l) => l.transactionHash))].reverse(); // newest first
console.log(`${swaps.length} stock-pool swaps in ${txs.length} transactions over ${BLOCKS} blocks`);

const fixtures = [];
const kinds: Record<string, number> = {};
for (const hash of txs) {
  if (fixtures.length >= MAX) break;
  const rc = await rpc<{ logs: Log[]; from: string; blockNumber: string }>("eth_getTransactionReceipt", [hash]);
  const tx = await rpc<{ from: string }>("eth_getTransactionByHash", [hash]);
  // Each Stock Token this transaction swapped in a registered pool.
  const tokens = [...new Set(rc.logs.filter((l) => l.topics[0] === SWAP && l.address.toLowerCase() === PM && byId.has(l.topics[1])).map((l) => byId.get(l.topics[1])!.token.toLowerCase()))];
  for (const token of tokens) {
    const transfers = rc.logs.filter((l) => l.address.toLowerCase() === token && l.topics[0] === TRANSFER && l.topics.length === 3);
    const net = new Map<string, bigint>();
    for (const t of transfers) {
      const v = BigInt(t.data);
      net.set(addr(t.topics[1]), (net.get(addr(t.topics[1])) ?? 0n) - v);
      net.set(addr(t.topics[2]), (net.get(addr(t.topics[2])) ?? 0n) + v);
    }
    net.delete(PM);
    net.delete("0x0000000000000000000000000000000000000000");
    const ranked = [...net.entries()].filter(([, v]) => v !== 0n).sort((a, b) => (b[1] < 0n ? -b[1] : b[1]) > (a[1] < 0n ? -a[1] : a[1]) ? 1 : -1);
    if (ranked.length === 0) continue; // nobody's holdings changed: an arbitrage loop through the pool
    const [trader, change] = ranked[0];
    const tokenSwaps = rc.logs.filter((l) => l.topics[0] === SWAP && byId.get(l.topics[1])?.token.toLowerCase() === token);
    const kind = [
      trader === tx.from.toLowerCase() ? "sender-trades" : "delivered-to-another",
      tokenSwaps.length > 1 ? "multi-swap" : "single-swap",
      transfers.filter((t) => addr(t.topics[1]) === trader || addr(t.topics[2]) === trader).length > 1 ? "several-transfers" : "one-transfer",
      ranked.length > 1 ? "other-holders-changed" : "only-trader-changed",
    ].join(",");
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    const relevant = rc.logs.filter((l) => (l.topics[0] === SWAP && l.address.toLowerCase() === PM) || (l.address.toLowerCase() === token && l.topics[0] === TRANSFER && l.topics.length === 3));
    fixtures.push({
      txHash: hash,
      block: parseInt(rc.blockNumber, 16).toString(),
      token: token,
      symbol: poolsFile.pools.find((p) => p.token.toLowerCase() === token)!.symbol,
      trader,
      isBuy: change > 0n,
      amount: (change < 0n ? -change : change).toString(),
      kind,
      pools: poolsFile.pools.filter((p) => p.token.toLowerCase() === token).map((p) => ({ id: p.id, tokenIs0: p.tokenIs0 })),
      // dataHex without 0x: forge's JSON reader would type 32-byte data as bytes32 and longer data as bytes.
      logs: relevant.map((l) => ({ address: l.address, topics: l.topics, dataHex: l.data.slice(2), logIndex: parseInt(l.logIndex, 16).toString() })),
    });
  }
}

mkdirSync("contracts/test/fixtures", { recursive: true });
writeFileSync(
  "contracts/test/fixtures/robinhood-trades.json",
  `${JSON.stringify({ _source: `Robinhood Chain receipts, blocks ${head - BLOCKS}-${head} (pnpm trade-fixtures)`, count: fixtures.length, fixtures }, null, 1)}\n`,
);
console.log(`${fixtures.length} fixtures`, kinds);
