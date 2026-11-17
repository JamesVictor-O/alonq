import type { Address } from "viem";

/**
 * Known external addresses (from the PRD appendix). Verify each one against the official
 * source before use: docs.robinhood.com/chain/contracts and dev.reactive.network.
 */
export const external = {
  reactiveSystem: "0x8888888888888888888888888888888888888888",
  robinhoodCallbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
  uniswapV4PoolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  uniswapV3Factory: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA",
} as const satisfies Record<string, Address>;

/** ALONQ deployments. Filled in from contracts/deployments after each deploy. */
export const alonq = {
  vaultFactory: (process.env.NEXT_PUBLIC_VAULT_FACTORY ?? "0x0000000000000000000000000000000000000000") as Address,
  executor: (process.env.NEXT_PUBLIC_EXECUTOR ?? "0x0000000000000000000000000000000000000000") as Address,
  tokenRegistry: (process.env.NEXT_PUBLIC_TOKEN_REGISTRY ?? "0x0000000000000000000000000000000000000000") as Address,
  leaderRegistry: (process.env.NEXT_PUBLIC_LEADER_REGISTRY ?? "0x0000000000000000000000000000000000000000") as Address,
};
