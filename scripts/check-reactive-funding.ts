/**
 * Checks that ALONQ's two gas tanks can keep copying: AlonqExecutor's native balance (pays Reactive's
 * callbacks on the destination chain) and AlonqReactive's REACT balance (pays for react()). Any debt on
 * either contract stops ALL execution, so debt is always a warning.
 *
 *   pnpm check-funding                       # dev: Base Sepolia + Lasna
 *   DEPLOYMENT=contracts/deployments/robinhood-reactive.json pnpm check-funding
 *
 * Env: DEPLOYMENT (deployment JSON), DEST_RPC, REACTIVE_RPC (default: the public RPCs for the deployment's
 * chains), MIN_EXECUTOR (ether, default 0.001), MIN_REACTIVE (REACT, default 0.1).
 * Exits 1 when anything needs topping up, so a scheduled job can alert on it.
 */
import { readFileSync } from "node:fs";

const FUNDING = "0xcb4c86b7"; // funding() → (uint256 balance, uint256 debt)

const RPCS: Record<number, string> = {
  84532: "https://sepolia.base.org",
  4663: "https://rpc.mainnet.chain.robinhood.com",
  5318007: "https://lasna-rpc.rnk.dev/",
  1597: "https://mainnet-rpc.rnk.dev/",
};
const NATIVE: Record<number, string> = { 84532: "ETH", 4663: "ETH", 5318007: "lREACT", 1597: "REACT" };

type Deployment = { executor: string; reactive: string; destChainId: number; reactiveChainId: number };

/** funding() on `to`, retried once: public testnet RPCs drop the odd request. */
async function funding(rpc: string, to: string): Promise<{ balance: bigint; debt: bigint }> {
  try {
    return await fundingOnce(rpc, to);
  } catch {
    return fundingOnce(rpc, to);
  }
}

async function fundingOnce(rpc: string, to: string): Promise<{ balance: bigint; debt: bigint }> {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data: FUNDING }, "latest"] }),
  });
  const body = (await res.json()) as { result?: string; error?: { message: string } };
  if (!body.result || body.result.length < 2 + 128) throw new Error(body.error?.message ?? `no funding() at ${to}`);
  return { balance: BigInt(`0x${body.result.slice(2, 66)}`), debt: BigInt(`0x${body.result.slice(66, 130)}`) };
}

const fmt = (wei: bigint) => (Number(wei) / 1e18).toFixed(6);
const units = (s: string) => BigInt(Math.round(Number(s) * 1e6)) * 10n ** 12n;

async function main() {
  const path = process.env.DEPLOYMENT ?? "contracts/deployments/dev-base-sepolia-lasna.json";
  const d = JSON.parse(readFileSync(path, "utf8")) as Deployment;
  const checks = [
    {
      name: "AlonqExecutor (callbacks)",
      address: d.executor,
      rpc: process.env.DEST_RPC ?? RPCS[d.destChainId],
      symbol: NATIVE[d.destChainId] ?? "native",
      min: units(process.env.MIN_EXECUTOR ?? "0.001"),
    },
    {
      name: "AlonqReactive (react)",
      address: d.reactive,
      rpc: process.env.REACTIVE_RPC ?? RPCS[d.reactiveChainId],
      symbol: NATIVE[d.reactiveChainId] ?? "REACT",
      min: units(process.env.MIN_REACTIVE ?? "0.1"),
    },
  ];

  let warnings = 0;
  for (const c of checks) {
    try {
      const { balance, debt } = await funding(c.rpc, c.address);
      const low = balance < c.min;
      console.log(`${c.name}  ${c.address}\n  balance ${fmt(balance)} ${c.symbol}   debt ${fmt(debt)} ${c.symbol}`);
      if (debt > 0n) {
        warnings++;
        console.log(`  WARNING: debt stops all execution. Send ${c.symbol}, then call coverDebt().`);
      }
      if (low) {
        warnings++;
        console.log(`  WARNING: below the ${fmt(c.min)} ${c.symbol} threshold. Top it up.`);
      }
    } catch (e) {
      warnings++;
      console.log(`${c.name}  ${c.address}\n  ERROR: ${(e as Error).message}`);
    }
  }
  if (warnings) process.exitCode = 1;
  else console.log("All funded.");
}

main();
