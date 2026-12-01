/**
 * SERVER ONLY. The Leader studio's signer: the testnet leader's key, from STUDIO_LEADER_PRIVATE_KEY (never
 * NEXT_PUBLIC_, never sent to the browser). Imported only by app/api/studio/route.ts.
 *
 * It signs exactly three kinds of transaction, all against the testnet's mock contracts: a buy or a sell of a listed
 * test stock on the mock venue (with the approval it needs), and a mint of test USDG. Nothing else: the same key
 * owns the testnet contracts, so the route must never forward arbitrary calls.
 */
import { createPublicClient, createWalletClient, encodeFunctionData, http, maxUint256, parseUnits, type Address, type Hash, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { isDev, reactiveLasna } from "@/config/chains";
import { alonq, devTrading } from "@/config/contracts";
import { erc20Abi, mockVenueAbi, usdgAbi } from "@/config/abis";

const reactiveFundingAbi = [
  { type: "function", name: "funding", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }, { type: "uint256" }] },
] as const;

/** Limits on what anyone using the page can make the leader do. */
export const LIMITS = {
  minBuyUsd: 1,
  maxBuyUsd: 1_000,
  sellPcts: [25, 50, 100] as const,
  /** Every leader trade costs the copy engine lREACT on Reactive Network: one trade at a time, then a pause. */
  cooldownSec: 20,
  /** Mint only while the leader holds less than this, so the button can't inflate the balance without end. */
  mintBelowUsd: 1_000,
  mintUsd: 1_000,
};

const key = process.env.STUDIO_LEADER_PRIVATE_KEY as Hex | undefined;
const account = isDev && key && /^0x[0-9a-fA-F]{64}$/.test(key) ? privateKeyToAccount(key) : null;
const rpc = process.env.BASE_SEPOLIA_RPC || undefined;

export const studio = {
  enabled: !!account && !!devTrading,
  leader: (account?.address ?? null) as Address | null,
};

const pub = createPublicClient({ chain: baseSepolia, transport: http(rpc) });
const wallet = account ? createWalletClient({ account, chain: baseSepolia, transport: http(rpc) }) : null;
const lasna = createPublicClient({ chain: reactiveLasna, transport: http() });

export type StudioRequest = { action: "buy"; token: Address; usd: number } | { action: "sell"; token: Address; pct: number } | { action: "mint" };
export type StudioResult = { ok: true; hash: Hash; text: string } | { ok: false; status: number; error: string };

let busy = false;
let lastAt = 0;

async function send(to: Address, data: Hex): Promise<Hash> {
  // The leader's own nonce, one transaction at a time (the lock below), each confirmed before the next.
  const hash = await wallet!.sendTransaction({ to, data, account: account!, chain: baseSepolia });
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (receipt.status !== "success") throw new Error("The transaction reverted.");
  return hash;
}

/** Validate, rate-limit and run one studio action as the leader. */
export async function runStudio(req: StudioRequest): Promise<StudioResult> {
  if (!studio.enabled || !wallet || !account || !devTrading) return { ok: false, status: 404, error: "The Leader studio isn't set up here." };
  if (busy) return { ok: false, status: 429, error: "The leader is already trading. Wait for that to confirm." };
  const wait = Math.ceil(LIMITS.cooldownSec - (Date.now() - lastAt) / 1000);
  if (req.action !== "mint" && wait > 0) return { ok: false, status: 429, error: `One trade every ${LIMITS.cooldownSec} seconds. Try again in ${wait}s.` };

  const me = account.address;
  const venue = devTrading.venue;
  busy = true;
  try {
    if (req.action === "mint") {
      const bal = await pub.readContract({ address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: [me] });
      if (bal >= BigInt(LIMITS.mintBelowUsd) * 10n ** 6n) return { ok: false, status: 400, error: `The leader already has over $${LIMITS.mintBelowUsd} of test USDG.` };
      const hash = await send(alonq.usdg, encodeFunctionData({ abi: usdgAbi, functionName: "mint", args: [me, BigInt(LIMITS.mintUsd) * 10n ** 6n] }));
      return { ok: true, hash, text: `Minted $${LIMITS.mintUsd} of test USDG.` };
    }

    const stock = devTrading.stocks.find((s) => s.address.toLowerCase() === String(req.token).toLowerCase());
    if (!stock) return { ok: false, status: 400, error: "That isn't one of the test stocks." };

    // A trade the copy engine can't see is a trade nobody copies: refuse it while Reactive is in debt.
    try {
      const [, debt] = await lasna.readContract({ address: alonq.reactive, abi: reactiveFundingAbi, functionName: "funding" });
      if (debt > 0n) return { ok: false, status: 503, error: "The copy engine is out of funds on Reactive Network, so this trade wouldn't be copied. Top it up first." };
    } catch {
      /* Lasna unreachable: trade anyway; the health banner reports it */
    }

    if (req.action === "buy") {
      if (!Number.isFinite(req.usd) || req.usd < LIMITS.minBuyUsd || req.usd > LIMITS.maxBuyUsd) {
        return { ok: false, status: 400, error: `Buy between $${LIMITS.minBuyUsd} and $${LIMITS.maxBuyUsd}.` };
      }
      const usdIn = parseUnits(req.usd.toFixed(2), 6);
      const cash = await pub.readContract({ address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: [me] });
      if (usdIn > cash) return { ok: false, status: 400, error: "The leader doesn't have that much test USDG. Mint some first." };
      const allowance = await pub.readContract({ address: alonq.usdg, abi: usdgAbi, functionName: "allowance", args: [me, venue] });
      if (allowance < usdIn) await send(alonq.usdg, encodeFunctionData({ abi: usdgAbi, functionName: "approve", args: [venue, maxUint256] }));
      lastAt = Date.now();
      const hash = await send(venue, encodeFunctionData({ abi: mockVenueAbi, functionName: "buy", args: [stock.address, usdIn] }));
      return { ok: true, hash, text: `The leader bought $${req.usd.toFixed(2)} of ${stock.symbol}.` };
    }

    if (!(LIMITS.sellPcts as readonly number[]).includes(req.pct)) return { ok: false, status: 400, error: "Sell 25%, 50% or all of it." };
    const bal = await pub.readContract({ address: stock.address, abi: erc20Abi, functionName: "balanceOf", args: [me] });
    const amount = (bal * BigInt(req.pct)) / 100n;
    if (amount === 0n) return { ok: false, status: 400, error: `The leader doesn't hold any ${stock.symbol}. Buy some first.` };
    const allowance = await pub.readContract({ address: stock.address, abi: erc20Abi, functionName: "allowance", args: [me, venue] });
    if (allowance < amount) await send(stock.address, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [venue, maxUint256] }));
    lastAt = Date.now();
    const hash = await send(venue, encodeFunctionData({ abi: mockVenueAbi, functionName: "sell", args: [stock.address, amount] }));
    return { ok: true, hash, text: `The leader sold ${req.pct === 100 ? "all" : `${req.pct}%`} of their ${stock.symbol}.` };
  } catch (e) {
    const msg = e instanceof Error ? (e as { shortMessage?: string }).shortMessage ?? e.message.split("\n")[0] : "Something went wrong.";
    return { ok: false, status: 502, error: `The transaction didn't go through: ${msg}` };
  } finally {
    busy = false;
  }
}
