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
  vaultFactory: "0xd6D1D75C225650dc03AC2817f074508aB7919d9f",
  executor: "0x05133207d93D71bF64e7d7dD53Ba33f35aEE98BF",
  tokenRegistry: "0x456dB5Ac92828B2f48bC0A68942932C415430216",
  leaderRegistry: "0x7A324b691BFA2A123A4C4c58F205f6C514a72740",
  eligibility: "0x4660701CCf722De04Fa4c5f6c8d23A824Fbf9dec",
  config: "0xA36cA5849D9f4A9B48CE6d62AB793ef0cC8E9953",
  usdg: "0x94F32f3623AbdD0D678bf30B4d7025c7B552187f",
  reactive: "0x81FcAC14cD9145A288D75249FE418c8B51399E22",
} as const satisfies Record<string, Address>;

/**
 * DEV ONLY: the mock venue and Stock Tokens of the testnet deployment, for the Leader studio's test trades. A trade
 * there moves the token from or to the venue, which the copy engine watches like a real pool. Null on mainnet.
 */
export const devTrading = isDev
  ? {
      venue: "0x033D547bF791FB3d94D60f2bBF415813b6B03796" as Address,
      stocks: [
        { symbol: "NVDA", address: "0x78cd1363f25df678f7E4B551e6cB8b1392b87F5a" as Address },
        { symbol: "TSLA", address: "0x0d6c51F1f0b908e441f82f385D9c9E4fB73DD865" as Address },
      ],
    }
  : null;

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
  /** AlonqReactive on Reactive Network (Lasna in dev): read for the owner's funding banner. */
  reactive: env(process.env.NEXT_PUBLIC_REACTIVE, isDev ? dev.reactive : ZERO),
};
