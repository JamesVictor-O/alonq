"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import type { ActivityRow } from "@/lib/copy/activity";

/** `leader` is the one it was created for: a closed vault no longer stores its leader onchain. */
export type VaultSummary = { address: Address; leader: Address; createdAt: number; tx: `0x${string}`; copied: number; skipped: number };
export type Activity = { vaults: VaultSummary[]; rows: ActivityRow[] };

/**
 * Copy activity for these vaults from the indexer, refreshed every 15 seconds. A request that takes longer than 13s
 * (the API route gives up on the indexer at 12s) is an error, shown at once rather than retried behind a loader:
 * the next refresh tries again.
 */
export function useActivity(vaults: readonly Address[] | undefined) {
  const key = (vaults ?? []).map((v) => v.toLowerCase()).sort().join(",");
  return useQuery({
    queryKey: ["vault-activity", key],
    enabled: !!vaults && vaults.length > 0,
    refetchInterval: 15_000,
    retry: false,
    queryFn: async (): Promise<Activity> => {
      const res = await fetch(`/api/vaults/activity?${new URLSearchParams({ addresses: key })}`, { signal: AbortSignal.timeout(13_000) }).catch(
        (e: unknown) => {
          throw new Error(e instanceof DOMException && e.name === "TimeoutError" ? "the indexer didn't answer in time" : "the indexer isn't reachable");
        },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't load activity.");
      return body as Activity;
    },
  });
}

/** The indexer's summary for one vault, if it has seen it. */
export const summaryOf = (a: Activity | undefined, vault: Address) => a?.vaults.find((v) => v.address.toLowerCase() === vault.toLowerCase());
