import { defineChain } from "viem";
import { robinhood, baseSepolia } from "viem/chains";

/** Reactive Network mainnet (Omni). Reactive contracts live here; users rarely touch it. */
export const reactiveMainnet = defineChain({
  id: 1597,
  name: "Reactive Network",
  nativeCurrency: { name: "REACT", symbol: "REACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://mainnet-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://reactscan.net" } },
});

/** Reactive Lasna testnet, paired with Base Sepolia during development. */
export const reactiveLasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  // Verify RPC and explorer URLs on dev.reactive.network before use.
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
  testnet: true,
});

const rpc = process.env.NEXT_PUBLIC_ROBINHOOD_RPC;

/** Robinhood Chain mainnet. Override the RPC with a dedicated provider in production. */
export const robinhoodChain = rpc
  ? { ...robinhood, rpcUrls: { default: { http: [rpc] } } }
  : robinhood;

/** Dev mode uses Base Sepolia as the stand-in destination (Robinhood testnet isn't a Reactive origin). */
export const isDev = process.env.NEXT_PUBLIC_ALONQ_ENV !== "mainnet";

export const appChains = isDev ? ([baseSepolia, robinhoodChain] as const) : ([robinhoodChain] as const);
