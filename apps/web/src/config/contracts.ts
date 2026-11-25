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
  vaultFactory: "0x158553460FFb5CAC105e7E225d5Ba1E18Efd27E1",
  executor: "0xa0208CC0296F82Bff34d629aF81ED7B9cc276eAA",
  tokenRegistry: "0x68dB5555665E54Ce9eEb2EC79BD972e77217093e",
  leaderRegistry: "0x754c707ABFA220F5788E8c934df4709a44f4104A",
  eligibility: "0x8d4c2F0b10af1Ea93702e2E9d2F2c1C8814b260a",
  config: "0x57584f032D07d8892920779b1De229858Bd498db",
  usdg: "0x9bb98a92c2642F653B220b4F2b854d9ba333A7F5",
} as const satisfies Record<string, Address>;

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const env = (v: string | undefined, fallback: Address) => (v ? (v as Address) : fallback);

/** ALONQ deployments. Env vars override; dev falls back to the live Base Sepolia deployment. */
export const alonq = {
  vaultFactory: env(process.env.NEXT_PUBLIC_VAULT_FACTORY, isDev ? dev.vaultFactory : ZERO),
  executor: env(process.env.NEXT_PUBLIC_EXECUTOR, isDev ? dev.executor : ZERO),
  tokenRegistry: env(process.env.NEXT_PUBLIC_TOKEN_REGISTRY, isDev ? dev.tokenRegistry : ZERO),
  leaderRegistry: env(process.env.NEXT_PUBLIC_LEADER_REGISTRY, isDev ? dev.leaderRegistry : ZERO),
  eligibility: env(process.env.NEXT_PUBLIC_ELIGIBILITY, isDev ? dev.eligibility : ZERO),
  config: env(process.env.NEXT_PUBLIC_ALONQ_CONFIG, isDev ? dev.config : ZERO),
  usdg: env(process.env.NEXT_PUBLIC_USDG, isDev ? dev.usdg : external.robinhoodUsdg),
};
