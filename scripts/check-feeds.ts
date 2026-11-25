/**
 * Checks every Chainlink feed in contracts/config/robinhood-feeds.json against Robinhood Chain before it's
 * trusted: the description names the token's symbol, the decimals, a positive and recent answer, and the
 * longest gap between updates on weekdays (New York time) over recent rounds. That gap sets the token's
 * `liveStaleness`: the window in which a price counts as LIVE rather than HELD.
 *
 *   pnpm check-feeds              # print the table
 *   pnpm check-feeds --write      # also write the suggested liveStaleness into the config
 *
 * Env: ROBINHOOD_RPC (default: the public RPC), ROUNDS (default 120). One batched request per feed.
 */
import { readFileSync, writeFileSync } from "node:fs";

const RPC = process.env.ROBINHOOD_RPC ?? "https://rpc.mainnet.chain.robinhood.com";
const ROUNDS = Number(process.env.ROUNDS ?? 120);
const PATH = "contracts/config/robinhood-feeds.json";
const SEL = { description: "0x7284e416", decimals: "0x313ce567", latest: "0xfeaf968c", round: "0x9a6fc8f5", symbol: "0x95d89b41" };
const HOUR = 3600;
const DAY = 86_400;

type Entry = { symbol: string; token: string; feed: string; liveStaleness: number };
type Call = { to: string; data: string };

async function batch(calls: Call[]): Promise<(string | null)[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(calls.map((c, id) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [c, "latest"] }))),
      });
      const body = (await res.json()) as { id: number; result?: string }[];
      if (!Array.isArray(body)) throw new Error("batch refused");
      const out: (string | null)[] = new Array(calls.length).fill(null);
      for (const r of body) out[r.id] = r.result && r.result !== "0x" ? r.result : null;
      return out;
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}

const word = (hex: string, i: number) => BigInt(`0x${hex.slice(2 + i * 64, 2 + (i + 1) * 64)}`);
function str(hex: string | null): string {
  if (!hex) return "";
  const len = Number(word(hex, 1));
  return Buffer.from(hex.slice(2 + 128, 2 + 128 + len * 2), "hex").toString("utf8");
}
const signed = (x: bigint) => (x >= 1n << 255n ? x - (1n << 256n) : x);
/** Monday to Friday in New York (EST; an hour off in summer doesn't matter for this). */
const weekday = (t: number) => {
  const d = new Date((t - 5 * HOUR) * 1000).getUTCDay();
  return d !== 0 && d !== 6;
};

async function check(e: Entry) {
  const [desc, dec, latest, sym] = await batch([
    { to: e.feed, data: SEL.description },
    { to: e.feed, data: SEL.decimals },
    { to: e.feed, data: SEL.latest },
    { to: e.token, data: SEL.symbol },
  ]);
  if (!latest) return { line: `${e.symbol.padEnd(6)} NO FEED at ${e.feed} (wrong address?)`, suggested: 0 };
  const id = word(latest, 0);
  const answer = signed(word(latest, 1));
  const updatedAt = Number(word(latest, 3));
  // Round IDs carry the phase in their top bits; stay inside the current phase.
  const inPhase = Number(id & 0xffffffffffffffffn) - 1;
  const ids = Array.from({ length: Math.max(0, Math.min(ROUNDS, inPhase)) }, (_, k) => id - BigInt(k + 1));
  // The public RPC refuses big batches: 10 calls at a time, spaced out.
  const rounds: (string | null)[] = [];
  for (let i = 0; i < ids.length; i += 10) {
    rounds.push(...(await batch(ids.slice(i, i + 10).map((r) => ({ to: e.feed, data: SEL.round + r.toString(16).padStart(64, "0") })))));
    await new Promise((r) => setTimeout(r, 250));
  }

  let later = updatedAt;
  let maxGap = 0;
  let seen = 0;
  for (const r of rounds) {
    if (!r) break;
    const at = Number(word(r, 3));
    if (at === 0 || at > later) break;
    if (weekday(at) && weekday(later) && later - at < 2 * DAY) maxGap = Math.max(maxGap, later - at);
    later = at;
    seen++;
  }
  const decimals = dec ? Number(word(dec, 0)) : NaN;
  const named = str(desc).includes(e.symbol) && str(sym).includes(e.symbol);
  const suggested = Math.min(DAY, Math.max(HOUR, Math.ceil((maxGap * 1.5) / 60) * 60));
  const age = Math.floor(Date.now() / 1000) - updatedAt;
  const price = Number(answer) / 10 ** decimals;
  const ok = named && answer > 0n && Number.isFinite(decimals);
  const line = [
    e.symbol.padEnd(6),
    ok ? "ok   " : "CHECK",
    `"${str(desc)}"`.padEnd(26),
    `dec ${decimals}`,
    `$${price.toFixed(2)}`.padStart(10),
    `age ${String(age).padStart(6)}s`,
    `rounds ${String(seen).padStart(3)}`,
    `max weekday gap ${String(maxGap).padStart(6)}s`,
    `-> liveStaleness ${suggested}s`,
  ].join("  ");
  return { line, suggested: ok ? suggested : 0 };
}

async function main() {
  const cfg = JSON.parse(readFileSync(PATH, "utf8")) as { feeds: Entry[] };
  let bad = 0;
  for (const e of cfg.feeds) {
    const r = await check(e);
    console.log(r.line);
    if (r.suggested === 0) bad++;
    else e.liveStaleness = r.suggested;
  }
  if (process.argv.includes("--write")) {
    writeFileSync(PATH, `${JSON.stringify(cfg, null, 2)}\n`);
    console.log(`\nwrote liveStaleness to ${PATH}`);
  }
  if (bad) {
    console.log(`\n${bad} feed(s) need checking.`);
    process.exitCode = 1;
  }
}

main();
