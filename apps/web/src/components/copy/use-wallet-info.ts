"use client";

import { useQuery } from "@tanstack/react-query";
import { useAccount, useConfig } from "wagmi";
import { walletBatches } from "./vault-actions";

/** Whether the connected wallet takes EIP-5792 batched calls. False until known, and without a wallet. */
export function useWalletBatches(): boolean {
  const config = useConfig();
  const { address, connector } = useAccount();
  const q = useQuery({
    queryKey: ["wallet-batches", address, connector?.id],
    enabled: !!address,
    staleTime: Infinity,
    queryFn: () => walletBatches(config, address!),
  });
  return q.data === true;
}

/**
 * The measured median time from a leader's trade to the copy, over the last 7 days, from the indexer
 * (Copied events' latencyBlocks × block time). Null when there's no data: then the app makes no claim.
 */
export function useCopyLatency(): number | null {
  const q = useQuery({
    queryKey: ["copy-latency"],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const res = await fetch("/api/vaults/latency", { signal: AbortSignal.timeout(13_000) });
      if (!res.ok) return null;
      const body = (await res.json()) as { medianSeconds: number | null };
      return body.medianSeconds;
    },
  });
  return q.data ?? null;
}

/** When the leader last traded a Stock Token (unix seconds), from the indexer; null if unknown or unavailable. */
export function useLeaderLastTrade(leader: string | undefined) {
  const q = useQuery({
    queryKey: ["leader-last", leader?.toLowerCase()],
    enabled: !!leader,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const res = await fetch(`/api/leaders/${leader}/last`, { signal: AbortSignal.timeout(13_000) });
      const body = (await res.json()) as { lastTradeAt: number | null; unavailable?: boolean };
      return body;
    },
  });
  return { lastTradeAt: q.data?.lastTradeAt ?? null, unavailable: q.data?.unavailable === true || q.isError };
}

/** "3 hours ago", "2 days ago". */
export function ago(unixSec: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - unixSec);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  if (s < 90) return "just now";
  if (s < 3600) return plural(Math.round(s / 60), "minute");
  if (s < 86_400) return plural(Math.round(s / 3600), "hour");
  return plural(Math.round(s / 86_400), "day");
}

/** A leader who hasn't traded in 30 days or more. */
export const inactive = (lastTradeAt: number | null, now = Date.now() / 1000) => lastTradeAt !== null && now - lastTradeAt >= 30 * 86_400;
