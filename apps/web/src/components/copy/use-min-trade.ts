"use client";

import { useReadContract } from "wagmi";
import { alonq } from "@/config/contracts";
import { factoryAbi, vaultAbi } from "@/config/abis";
import { chainId } from "@/components/app/use-vaults";

/** $1, the deploy scripts' value, until the chain answers. */
const FALLBACK = 1_000_000n;

/** The vault's minimum trade (AlonqVault.MIN_TRADE, shared by every clone through the implementation). */
export function useMinTrade(): bigint {
  const impl = useReadContract({ chainId, address: alonq.vaultFactory, abi: factoryAbi, functionName: "IMPLEMENTATION", query: { staleTime: Infinity } });
  const min = useReadContract({
    chainId,
    address: impl.data,
    abi: vaultAbi,
    functionName: "MIN_TRADE",
    query: { enabled: !!impl.data, staleTime: Infinity },
  });
  return min.data ?? FALLBACK;
}
