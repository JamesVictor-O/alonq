/**
 * The two FundingProviders: LI.FI on mainnet (bridge + swap from Ethereum, Base or Arbitrum into USDG on
 * Robinhood Chain, which LI.FI supports: checked against its /v1/chains and a live quote), and a testnet one
 * that mints mock USDG. Network code; the maths and wording are in quote.ts.
 */
import { createPublicClient, erc20Abi, http, type Address } from "viem";
import { arbitrum, base, mainnet } from "viem/chains";
import { readLifiQuote, readLifiStatus, type BridgeStatus, type FundingProvider, type FundQuote, type SourceAsset } from "./quote";

const LIFI = "https://li.quest/v1";
const INTEGRATOR = "alonq";

/** Where we look for money to move, to start: Ethereum, Base and Arbitrum. */
export const SOURCE_CHAINS = [mainnet, base, arbitrum] as const;

const STABLES: Record<number, { USDC: Address; USDT: Address }> = {
  [mainnet.id]: { USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", USDT: "0xdAC17F958D2ee523a2206206994597C13D831ec7" },
  [base.id]: { USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", USDT: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2" },
  [arbitrum.id]: { USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", USDT: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9" },
};
const NATIVE: Address = "0x0000000000000000000000000000000000000000";

async function ethPrice(): Promise<number> {
  try {
    const res = await fetch(`${LIFI}/token?chain=1&token=ETH`);
    return Number(((await res.json()) as { priceUSD?: string }).priceUSD) || 0;
  } catch {
    return 0;
  }
}

export function lifiProvider(toChainId: number): FundingProvider {
  return {
    id: "lifi",
    async sources(owner) {
      const price = await ethPrice();
      const found: SourceAsset[] = [];
      await Promise.all(
        SOURCE_CHAINS.map(async (chain) => {
          const client = createPublicClient({ chain, transport: http() });
          const s = STABLES[chain.id];
          const [eth, usdc, usdt] = await Promise.all([
            client.getBalance({ address: owner }).catch(() => 0n),
            client.readContract({ address: s.USDC, abi: erc20Abi, functionName: "balanceOf", args: [owner] }).catch(() => 0n),
            client.readContract({ address: s.USDT, abi: erc20Abi, functionName: "balanceOf", args: [owner] }).catch(() => 0n),
          ]);
          const add = (symbol: SourceAsset["symbol"], address: Address, decimals: number, balance: bigint, usd: number) =>
            balance > 0n && found.push({ chainId: chain.id, chainName: chain.name, symbol, address, decimals, balance, usd });
          add("USDC", s.USDC, 6, usdc, Number(usdc) / 1e6);
          add("USDT", s.USDT, 6, usdt, Number(usdt) / 1e6);
          add("ETH", NATIVE, 18, eth, (Number(eth) / 1e18) * price);
        }),
      );
      return found.sort((a, b) => b.usd - a.usd); // the largest is preselected
    },
    async quote(owner, source, usd, toToken) {
      const amount =
        source.symbol === "ETH" ? BigInt(Math.floor((usd / (source.usd / (Number(source.balance) / 1e18))) * 1e18)) : BigInt(Math.round(usd * 1e6));
      const q = new URLSearchParams({
        fromChain: String(source.chainId),
        toChain: String(toChainId),
        fromToken: source.address,
        toToken,
        fromAmount: (amount > source.balance ? source.balance : amount).toString(),
        fromAddress: owner,
        integrator: INTEGRATOR,
      });
      const res = await fetch(`${LIFI}/quote?${q}`);
      const body = await res.json();
      if (!res.ok || !body.estimate) throw new Error(body.message ?? "No route for this amount right now.");
      return readLifiQuote(body, source.chainName);
    },
    async status(txHash, fromChain, toChain): Promise<BridgeStatus> {
      const res = await fetch(`${LIFI}/status?${new URLSearchParams({ txHash, fromChain: String(fromChain), toChain: String(toChain) })}`);
      if (res.status === 404) return { phase: "bridging" }; // not indexed yet
      return readLifiStatus(await res.json());
    },
  };
}

/** Where a LI.FI move can be followed. */
export const lifiExplorer = (txHash: string) => `https://scan.li.fi/tx/${txHash}`;

/** Testnet: nothing to bridge. USDG is minted by the dev mock; test ETH comes from a faucet (they need a person). */
export const testnetProvider = {
  id: "testnet" as const,
  faucetUrl: "https://docs.base.org/base-chain/tools/network-faucets",
  /** Mock USDG to mint per click. */
  mintAmount: 500_000_000n,
};

export type { FundQuote };
