import type { Address } from "viem";
import dev from "../../../contracts/deployments/dev-base-sepolia-lasna.json";

/**
 * Where ALONQ's vaults live, for the copy activity. VAULTS_CHAIN picks it:
 * - "baseSepolia" (default): the dev deployment (contracts/deployments/dev-base-sepolia-lasna.json).
 * - "robinhood": a mainnet deployment, from VAULT_FACTORY, EXECUTOR and VAULTS_START_BLOCK.
 * VAULTS_START_BLOCK also moves the dev start later: Base Sepolia's public RPC answers eth_getLogs over 200
 * blocks at most, so a full backfill from the deployment is slow without a dedicated RPC (PONDER_RPC_URL_84532).
 */
const DEFAULT_BASE_SEPOLIA_RPC = "https://sepolia.base.org,https://base-sepolia.drpc.org";

export type VaultsConfig = {
  chain: "baseSepolia" | "robinhood";
  /** One RPC URL, or several (comma-separated in the env): Ponder spreads requests and retries across them. */
  /** AlonqReactive on Reactive Network (TransferIgnored), and where to start reading it. */
  reactive: Address;
  reactiveRpc: string;
  reactiveStartBlock: number;
  rpc: string | string[];
  factory: Address;
  executor: Address;
  startBlock: number;
  getLogsRange: number;
};

const start = (fallback: number) => Number(process.env.VAULTS_START_BLOCK ?? fallback);

function config(): VaultsConfig {
  if (process.env.VAULTS_CHAIN === "robinhood") {
    if (!process.env.VAULT_FACTORY || !process.env.EXECUTOR) throw new Error("VAULTS_CHAIN=robinhood needs VAULT_FACTORY and EXECUTOR");
    return {
      chain: "robinhood",
      reactive: (process.env.ALONQ_REACTIVE ?? "0x0000000000000000000000000000000000000000") as Address,
      reactiveRpc: process.env.PONDER_RPC_URL_1597 ?? "https://mainnet-rpc.rnk.dev/",
      reactiveStartBlock: Number(process.env.REACTIVE_START_BLOCK ?? 0),
      rpc: "",
      factory: process.env.VAULT_FACTORY as Address,
      executor: process.env.EXECUTOR as Address,
      startBlock: start(0),
      getLogsRange: 10_000,
    };
  }
  return {
    chain: "baseSepolia",
    reactive: dev.reactive as Address,
    reactiveRpc: process.env.PONDER_RPC_URL_5318007 ?? "https://lasna-rpc.rnk.dev/",
    reactiveStartBlock: Number(process.env.REACTIVE_START_BLOCK ?? dev.reactiveStartBlock),
    // sepolia.base.org has pruned everything before block 50,000,000, but Ponder's startup still asks for older
    // blocks; dRPC keeps full history, so with both, a pruned-block request is retried there instead of failing.
    rpc: (process.env.PONDER_RPC_URL_84532 ?? DEFAULT_BASE_SEPOLIA_RPC).split(",").map((u) => u.trim()),
    factory: dev.factory as Address,
    executor: dev.executor as Address,
    startBlock: start(dev.destStartBlock),
    // 100: dRPC's free tier caps eth_getLogs at 100 blocks (the public Base RPC at 200).
    getLogsRange: Number(process.env.VAULTS_GETLOGS_RANGE ?? 100),
  };
}

export const vaults = config();
export const BASE_SEPOLIA_ID = dev.destChainId;
export const REACTIVE_CHAIN_ID = dev.reactiveChainId;
