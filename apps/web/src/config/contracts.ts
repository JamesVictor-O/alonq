import type { Address } from "viem";
import { isDev } from "@/config/chains";

/**
 * Known external addresses (from the PRD appendix). Verify each one against the official
 * source before use: docs.robinhood.com/chain/contracts and dev.reactive.network.
 */
export const external = {
  reactiveSystem: "0x8888888888888888888888888888888888888888",
  robinhoodCallbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
  uniswapV4PoolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  uniswapV3Factory: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA",
  robinhoodUsdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
} as const satisfies Record<string, Address>;

/** The live dev deployment (contracts/deployments/dev-base-sepolia-lasna.json). Testnet, public. */
const dev = {
  vaultFactory: "0xf124f1E52A0CB6D18CEE4552C815ee45B796298B",
  executor: "0x7586DCD5aE62E50F10ae32968e59262E2b77bAb2",
  tokenRegistry: "0xaEe92579EF71eD77FB743157A972150BAE151e1b",
  leaderRegistry: "0x476A308F0D6B9A7eC11998Ea061aF1D4F9Aef2B8",
  usdg: "0x993235d45C440d27E5e8eAcb0faD049fBd74bcE0",
} as const satisfies Record<string, Address>;

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const env = (v: string | undefined, fallback: Address) => (v ? (v as Address) : fallback);

/** ALONQ deployments. Env vars override; dev falls back to the live Base Sepolia deployment. */
export const alonq = {
  vaultFactory: env(process.env.NEXT_PUBLIC_VAULT_FACTORY, isDev ? dev.vaultFactory : ZERO),
  executor: env(process.env.NEXT_PUBLIC_EXECUTOR, isDev ? dev.executor : ZERO),
  tokenRegistry: env(process.env.NEXT_PUBLIC_TOKEN_REGISTRY, isDev ? dev.tokenRegistry : ZERO),
  leaderRegistry: env(process.env.NEXT_PUBLIC_LEADER_REGISTRY, isDev ? dev.leaderRegistry : ZERO),
  usdg: env(process.env.NEXT_PUBLIC_USDG, isDev ? dev.usdg : external.robinhoodUsdg),
};

/**
 * Leaders shown in the follow flow until the indexer (Phase 4) can list everyone in LeaderRegistry.
 * Comma-separated in NEXT_PUBLIC_FEATURED_LEADERS; dev defaults to the dev leader. `?leader=0x…` adds one.
 */
export const featuredLeaders: Address[] = (
  process.env.NEXT_PUBLIC_FEATURED_LEADERS ?? (isDev ? "0xc91E9c4Bb87DA53623BAfF446cbbBB9b818fD6aC" : "")
)
  .split(",")
  .map((a) => a.trim())
  .filter(Boolean) as Address[];
