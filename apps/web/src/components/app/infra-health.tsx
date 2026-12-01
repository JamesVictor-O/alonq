"use client";

import { useReadContract } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { createPublicClient, http, zeroAddress } from "viem";
import { isDev, reactiveLasna, reactiveMainnet } from "@/config/chains";
import { alonq } from "@/config/contracts";
import { executorAbi } from "@/config/abis";
import { chainId } from "@/components/app/use-vaults";
import { assess, type Execution, type Funding, type Health } from "@/lib/infra-health";

const reactiveChain = isDev ? reactiveLasna : reactiveMainnet;
const pair = (d: readonly [bigint, bigint] | undefined): Funding | null => (d ? { balance: d[0], debt: d[1] } : null);

/**
 * ALONQ's automation health (lib/infra-health.ts), refreshed every minute: both contracts' funding and debt read
 * onchain, and the executor's recent callbacks from the indexer. `null` while the first reads are in flight.
 */
export function useInfraHealth(): Health | null {
  const executor = useReadContract({ chainId, address: alonq.executor, abi: executorAbi, functionName: "funding", query: { refetchInterval: 60_000 } });
  const reactive = useQuery({
    queryKey: ["reactive-funding", alonq.reactive],
    enabled: alonq.reactive !== zeroAddress,
    refetchInterval: 60_000,
    retry: 1,
    queryFn: () =>
      createPublicClient({ chain: reactiveChain, transport: http(undefined, { timeout: 12_000 }) }).readContract({
        address: alonq.reactive,
        abi: executorAbi, // AlonqReactive.funding() has the same signature
        functionName: "funding",
      }),
  });
  const execution = useQuery({
    queryKey: ["execution-health"],
    refetchInterval: 60_000,
    retry: false,
    queryFn: async (): Promise<Execution> => {
      const res = await fetch("/api/health/execution", { signal: AbortSignal.timeout(13_000) });
      if (!res.ok) throw new Error("unavailable");
      return (await res.json()) as Execution;
    },
  });
  const settled = (q: { isPending: boolean; fetchStatus?: string }) => !q.isPending || q.fetchStatus === "idle";
  if (!settled(executor) || !settled(reactive) || !settled(execution)) return null;
  return assess({
    executor: executor.isError ? null : pair(executor.data),
    reactive: alonq.reactive === zeroAddress || reactive.isError ? null : pair(reactive.data),
    execution: execution.isError ? null : (execution.data ?? null),
    // "Now" is when these reads were made, so staleness is judged against the data actually shown.
    now: Math.floor(Math.max(executor.dataUpdatedAt, executor.errorUpdatedAt, execution.dataUpdatedAt, execution.errorUpdatedAt) / 1000),
  });
}

/**
 * For everyone: when copying is known to be stopped (an alert), can't be confirmed, or is running late, say so
 * plainly, and that funds are safe and withdrawable. Nothing when it's known to be running.
 */
export function CopyingStoppedBanner() {
  const health = useInfraHealth();
  if (!health) return null;
  const safe = "Your vault and its funds are unaffected, and you can withdraw at any time.";
  if (health.copyingStopped) {
    return (
      <div role="alert" className="mb-6 rounded-[20px] bg-persimmon/12 px-5 py-4 text-[14.5px] leading-relaxed text-persimmon-ink">
        <strong className="font-semibold">Copying is paused across ALONQ.</strong> The automation that places copies can&apos;t run right now, so
        no vault is copying trades. {safe}
      </div>
    );
  }
  if (!health.unverified && !health.delayed) return null;
  return (
    <div role="status" className="mb-6 rounded-[20px] bg-canvas px-5 py-4 text-[14.5px] leading-relaxed text-body">
      <strong className="font-semibold">{health.unverified ? "We can't confirm copying is running." : "Copies are running late."}</strong>{" "}
      {health.unverified
        ? "ALONQ couldn't check its automation just now, so a trade may not be copied straight away."
        : "Some of a leader's recent trades are still reaching followers."}{" "}
      {safe}
    </div>
  );
}
