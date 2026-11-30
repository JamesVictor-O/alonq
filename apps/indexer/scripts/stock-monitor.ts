/**
 * The stock-safety monitor. Every INTERVAL seconds it reads Robinhood's asset API, works out each listed Stock
 * Token's execution status (lib/monitor-policy.ts), brings TokenRegistry's monitor restrictions in line, and
 * posts a heartbeat with the data's time. The data time comes from the response's Age and Date headers (the body
 * has none and is served through a CDN); a response that can't be dated, or is older than MAX_DATA_AGE, is not
 * used. A cycle that fails anywhere posts no heartbeat: after the registry's maxMonitorAge, vaults refuse new buys
 * until the monitor reports again.
 *
 *   pnpm --filter indexer stock-monitor            # dry run: print the plan, send nothing
 *   pnpm --filter indexer stock-monitor --send     # apply it and keep running
 *   pnpm --filter indexer stock-monitor --send --once
 *
 * Env: TOKEN_REGISTRY (required), MONITOR_PRIVATE_KEY (with --send; the registry's monitor key, which can only
 * restrict tokens, clear its own restrictions and post heartbeats), ROBINHOOD_RPC, INTERVAL (default 300),
 * MAX_DATA_AGE (seconds, default 600; must be under the registry's maxMonitorAge).
 */
import { createPublicClient, createWalletClient, getAddress, hexToString, http, parseAbi, stringToHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhood } from "viem/chains";
import { ASSETS_API, CHAIN_ID, RPC_URL } from "../lib/chain";
import { dataTime, indexAssets, plan, STATUS, untrustworthy, type Action, type Onchain } from "../lib/monitor-policy";

const REGISTRY_ABI = parseAbi([
  "function allTokens() view returns (address[])",
  "function monitor() view returns (address)",
  "function monitorAsOf() view returns (uint64)",
  "function maxMonitorAge() view returns (uint32)",
  "function restriction(address token, uint8 source) view returns ((uint8 status, uint64 since, bytes32 reason))",
  "function monitorRestrict(address token, uint8 status, bytes32 reason)",
  "function monitorClear(address token, bytes32 reason)",
  "function heartbeat(uint64 asOf)",
]);
const MONITOR_SOURCE = 1; // RestrictionSource.Monitor

const args = new Set(process.argv.slice(2));
const SEND = args.has("--send");
const ONCE = args.has("--once") || !SEND;
const INTERVAL = Number(process.env.INTERVAL ?? 300) * 1000;
const MAX_DATA_AGE = Number(process.env.MAX_DATA_AGE ?? 600);
const REGISTRY = process.env.TOKEN_REGISTRY;
if (!REGISTRY) throw new Error("set TOKEN_REGISTRY");
const registry = getAddress(REGISTRY);

const client = createPublicClient({ chain: robinhood, transport: http(RPC_URL, { retryCount: 4, retryDelay: 2_000, timeout: 30_000 }) });
const account = SEND ? privateKeyToAccount(requireKey()) : null;
const wallet = account ? createWalletClient({ account, chain: robinhood, transport: http(RPC_URL) }) : null;

function requireKey(): Hex {
  const k = process.env.MONITOR_PRIVATE_KEY;
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error("--send needs MONITOR_PRIVATE_KEY");
  return k as Hex;
}

const log = (...m: unknown[]) => console.log(new Date().toISOString(), ...m);

/** The API response and the data time a heartbeat may claim for it. Throws on anything that can't be trusted. */
async function fetchAssets(): Promise<{ assets: unknown[]; asOf: number }> {
  const fetchedAt = Math.floor(Date.now() / 1000); // before the request: never later than the data
  const res = await fetch(ASSETS_API, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${ASSETS_API}: HTTP ${res.status}`);
  // Logged every cycle: the evidence for how the CDN dates this endpoint (see apps/indexer/README.md).
  const h = (k: string) => res.headers.get(k) ?? "-";
  log(`api headers: x-cache=${h("x-cache")} age=${h("age")} date=${h("date")} cache-control=${h("cache-control")}`);
  const fresh = dataTime(fetchedAt, res.headers, MAX_DATA_AGE);
  if (!fresh.ok) throw new Error(`${ASSETS_API}: ${fresh.reason}`);
  const body = (await res.json()) as { assets?: unknown };
  if (!Array.isArray(body.assets) || body.assets.length === 0) throw new Error(`${ASSETS_API}: no assets`);
  return { assets: body.assets, asOf: fresh.asOf };
}

async function readOnchain(): Promise<Onchain[]> {
  const tokens = await client.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "allTokens" });
  const rows = await Promise.all(
    tokens.map((token) => client.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "restriction", args: [token, MONITOR_SOURCE] })),
  );
  return tokens.map((token, i) => ({ token, status: rows[i].status, reason: decodeReason(rows[i].reason) }));
}

function decodeReason(r: Hex): string {
  return hexToString(r, { size: 32 }).replace(/\0+$/, "");
}

async function apply(a: Action): Promise<void> {
  if (!wallet || !account) return;
  const reason = stringToHex(a.reason, { size: 32 });
  const hash =
    a.kind === "restrict"
      ? await wallet.writeContract({ address: registry, abi: REGISTRY_ABI, functionName: "monitorRestrict", args: [a.token as Address, STATUS[a.status], reason] })
      : await wallet.writeContract({ address: registry, abi: REGISTRY_ABI, functionName: "monitorClear", args: [a.token as Address, reason] });
  const r = await client.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${a.kind} ${a.token} reverted: ${hash}`);
  log(`${a.kind} ${a.symbol ?? a.token} ${a.kind === "restrict" ? a.status + " " : ""}${a.reason}`, hash);
}

async function cycle(): Promise<void> {
  const { assets, asOf } = await fetchAssets();
  const index = indexAssets(assets, CHAIN_ID);
  const broken = untrustworthy(index);
  if (broken) throw new Error(`${ASSETS_API}: ${broken}`);
  const onchain = await readOnchain();
  const actions = plan(onchain, index.entries);
  log(
    `${onchain.length} listed tokens, ${index.entries.size} in the API (${index.malformed} malformed), ` +
      `data ${Math.floor(Date.now() / 1000) - asOf}s old, ${actions.length} change(s)`,
  );
  for (const a of actions) {
    if (SEND) await apply(a);
    else log("would", a.kind, a.symbol ?? a.token, a.kind === "restrict" ? a.status : "", a.reason);
  }
  if (!SEND || !wallet) return;

  const block = await client.getBlock();
  const at = BigInt(Math.min(asOf, Number(block.timestamp)));
  const last = await client.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "monitorAsOf" });
  if (at <= last) return; // a heartbeat for this data already went out
  const hash = await wallet.writeContract({ address: registry, abi: REGISTRY_ABI, functionName: "heartbeat", args: [at] });
  const r = await client.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`heartbeat reverted: ${hash}`);
  log("heartbeat", at.toString(), hash);
}

async function main(): Promise<void> {
  const [monitor, maxAge] = await Promise.all([
    client.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "monitor" }),
    client.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "maxMonitorAge" }),
  ]);
  log(`registry ${registry}, monitor ${monitor}, max age ${maxAge}s, ${SEND ? "sending" : "dry run"}`);
  if (account && getAddress(monitor) !== account.address) throw new Error(`MONITOR_PRIVATE_KEY is ${account.address}, not the registry's monitor`);
  if (INTERVAL >= maxAge * 1000) log(`warning: INTERVAL ${INTERVAL / 1000}s is not under the registry's max age; buys will pause between reports`);
  if (!Number.isFinite(MAX_DATA_AGE) || MAX_DATA_AGE <= 0 || MAX_DATA_AGE >= maxAge) {
    throw new Error(`MAX_DATA_AGE ${MAX_DATA_AGE}s must be positive and under the registry's max age (${maxAge}s)`);
  }

  for (;;) {
    try {
      await cycle();
    } catch (e) {
      // No heartbeat: if this persists past maxMonitorAge, vaults stop new buys. That's the intended failure mode.
      log("cycle failed, no heartbeat:", (e as Error).message);
      if (ONCE) process.exitCode = 1;
    }
    if (ONCE) return;
    await new Promise((r) => setTimeout(r, INTERVAL));
  }
}

await main();
