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
  vaultFactory: "0x2Abad8b8D3D0714F670FBA40276E3B5375d2f7B9",
  executor: "0x7A89366a3eB79c1cae9Fd6E2bb7CbF69F31C6a92",
  tokenRegistry: "0xD3672C737824998d0087075a39592E84B4FE4F75",
  leaderRegistry: "0x17c9D44a3170a1fB921C19C8309C83f58C17716E",
  eligibility: "0x02e5072aB4522fB32c12624f2CC9D40E8b49ba5d",
  config: "0xF9ddB7Dc594f349f47C13D8b5DE484f8463714c9",
  usdg: "0x96F7BA8E912840D9eB2f0b813A2aC02A2f45F7C6",
  reactive: "0x51dc09F54B39cb69AD2F5a660d9819E7FCc2c8fd",
} as const satisfies Record<string, Address>;

/**
 * DEV ONLY: the mock venue and Stock Tokens of the testnet deployment, for the Leader studio's test trades. A trade
 * there moves the token from or to the venue, which the copy engine watches like a real pool. Null on mainnet.
 */
export const devTrading = isDev
  ? {
      venue: "0x2D6139aED59e3643fD92EdB11DfC8B8CB26F8ee8" as Address,
      stocks: [
        { symbol: "NVDA", address: "0x43622dD1861EA5728CDfC32AEa5D5335928D884E" as Address },
        { symbol: "TSLA", address: "0x3B9C0fD5f74C9c04505a474602A31e4A08906875" as Address },
      ],
    }
  : null;

const ZERO ="0x0000000000000000000000000000000000000000" as Address;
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
