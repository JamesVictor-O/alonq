/**
 * Funding: moving money from another chain into USDG (and a little gas) on the app's chain. Pure helpers for
 * the Fund step: the provider interface, a LI.FI quote read into one plain screen, and a bridge status read into
 * the progress states. Tested without a network.
 */

export type SourceChain = { id: number; name: string };
export type SourceAsset = { chainId: number; chainName: string; symbol: "USDC" | "USDT" | "ETH"; address: `0x${string}`; decimals: number; balance: bigint; usd: number };

/** What the Fund screen shows and executes. Amounts in the asset's units; dollars as numbers. */
export type FundQuote = {
  id: string;
  from: { chainId: number; chainName: string; symbol: string; amount: bigint; decimals: number; usd: number };
  /** USDG units (6 decimals) the user receives, and the guaranteed minimum. */
  toUsdg: bigint;
  toUsdgMin: bigint;
  feesUsd: number;
  gasUsd: number;
  seconds: number;
  /** The contract to approve for an ERC-20 source (absent for native ETH). */
  approvalAddress: `0x${string}` | null;
  tx: { to: `0x${string}`; data: `0x${string}`; value: bigint; chainId: number };
  /** Quotes go stale fast: re-quote after this (ms since epoch). */
  expiresAt: number;
};

/** Every way of funding implements this: LI.FI on mainnet, a mint and a faucet on testnet. */
export interface FundingProvider {
  readonly id: "lifi" | "testnet";
  /** Where the user holds money that could be moved, largest first. */
  sources(owner: `0x${string}`): Promise<SourceAsset[]>;
  quote(owner: `0x${string}`, source: SourceAsset, usd: number, toToken: `0x${string}`): Promise<FundQuote>;
  status(txHash: `0x${string}`, fromChain: number, toChain: number): Promise<BridgeStatus>;
}

export const QUOTE_TTL_MS = 50_000;

type LifiCost = { amountUSD?: string };
type LifiQuote = {
  id: string;
  action: { fromChainId: number; fromToken: { symbol: string; decimals: number; priceUSD?: string }; fromAmount: string };
  estimate: {
    toAmount: string;
    toAmountMin: string;
    fromAmountUSD?: string;
    approvalAddress?: string;
    executionDuration: number;
    feeCosts?: LifiCost[];
    gasCosts?: LifiCost[];
  };
  transactionRequest: { to: string; data: string; value?: string; chainId: number };
};

const sum = (c: LifiCost[] | undefined) => (c ?? []).reduce((a, x) => a + (Number(x.amountUSD) || 0), 0);
const NATIVE = "0x0000000000000000000000000000000000000000";

/** A LI.FI /v1/quote response as the Fund screen needs it. */
export function readLifiQuote(q: LifiQuote, chainName: string, now = Date.now()): FundQuote {
  const fromAmount = BigInt(q.action.fromAmount);
  const decimals = q.action.fromToken.decimals;
  const fromUsd = Number(q.estimate.fromAmountUSD) || (Number(fromAmount) / 10 ** decimals) * (Number(q.action.fromToken.priceUSD) || 0);
  const approval = q.estimate.approvalAddress && q.action.fromToken.symbol !== "ETH" ? (q.estimate.approvalAddress as `0x${string}`) : null;
  return {
    id: q.id,
    from: { chainId: q.action.fromChainId, chainName, symbol: q.action.fromToken.symbol, amount: fromAmount, decimals, usd: fromUsd },
    toUsdg: BigInt(q.estimate.toAmount),
    toUsdgMin: BigInt(q.estimate.toAmountMin),
    feesUsd: sum(q.estimate.feeCosts),
    gasUsd: sum(q.estimate.gasCosts),
    seconds: q.estimate.executionDuration,
    approvalAddress: approval === NATIVE ? null : approval,
    tx: {
      to: q.transactionRequest.to as `0x${string}`,
      data: q.transactionRequest.data as `0x${string}`,
      value: BigInt(q.transactionRequest.value ?? "0"),
      chainId: q.transactionRequest.chainId,
    },
    expiresAt: now + QUOTE_TTL_MS,
  };
}

const dollars = (x: number) => `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const units = (u: bigint) => dollars(Number(u) / 1e6);

/** "Move $20.00 USDC from Base → $19.94 USDG on Robinhood Chain", the time and every cost in dollars. */
export function formatQuote(q: FundQuote, toChainName: string): { headline: string; time: string; costs: string; minimum: string } {
  const amount = Number(q.from.amount) / 10 ** q.from.decimals;
  const fromText = q.from.symbol === "ETH" ? `${amount.toLocaleString("en-US", { maximumFractionDigits: 5 })} ETH (${dollars(q.from.usd)})` : `${dollars(amount)} ${q.from.symbol}`;
  const secs = q.seconds < 60 ? `about ${Math.max(1, Math.round(q.seconds))} seconds` : `about ${Math.round(q.seconds / 60)} minutes`;
  return {
    headline: `Move ${fromText} from ${q.from.chainName} → ${units(q.toUsdg)} USDG on ${toChainName}`,
    time: `Arrives in ${secs}.`,
    costs: `Fees ${dollars(q.feesUsd)}, network gas ${dollars(q.gasUsd)}.`,
    minimum: `You'll get at least ${units(q.toUsdgMin)} USDG, or the move is refunded.`,
  };
}

export const quoteExpired = (q: FundQuote, now = Date.now()) => now >= q.expiresAt;

export type BridgeStatus =
  | { phase: "bridging" }
  | { phase: "arrived"; received: bigint | null; receiveTx: string | null }
  | { phase: "partial"; message: string }
  | { phase: "refunded"; message: string }
  | { phase: "failed"; message: string };

type LifiStatus = { status: string; substatus?: string; substatusMessage?: string; receiving?: { amount?: string; txHash?: string; token?: { symbol?: string } } };

/** A LI.FI /v1/status response as a progress state, with plain-language recovery for the bad ones. */
export function readLifiStatus(s: LifiStatus): BridgeStatus {
  if (s.status === "DONE") {
    if (s.substatus === "PARTIAL") {
      const what = s.receiving?.token?.symbol ? `${s.receiving.token.symbol} instead of USDG` : "a different token than USDG";
      return { phase: "partial", message: `The move finished, but you received ${what}. It's in your wallet on the destination chain; swap it to USDG, or ask us for help.` };
    }
    if (s.substatus === "REFUNDED") return { phase: "refunded", message: "The move couldn't complete, so it was refunded to your wallet on the source chain. Nothing was lost; try again." };
    return { phase: "arrived", received: s.receiving?.amount ? BigInt(s.receiving.amount) : null, receiveTx: s.receiving?.txHash ?? null };
  }
  if (s.status === "FAILED") {
    return { phase: "failed", message: `The move failed${s.substatusMessage ? `: ${s.substatusMessage}` : ""}. If funds left your wallet, they're refunded automatically; check the explorer link, then try again.` };
  }
  return { phase: "bridging" }; // PENDING, NOT_FOUND (not indexed yet)
}
