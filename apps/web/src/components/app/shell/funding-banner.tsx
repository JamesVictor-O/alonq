"use client";

import { useAccount, useReadContract } from "wagmi";
import { twMerge } from "tailwind-merge";
import { alonq } from "@/config/contracts";
import { executorAbi } from "@/config/abis";
import { chainId } from "@/components/app/use-vaults";
import { useInfraHealth } from "@/components/app/infra-health";

const STATUS = { healthy: "healthy", degraded: "at risk", unknown: "partly unknown", down: "stopped" } as const;

/**
 * Operator only (the wallet that deployed the executor): the automation's health in full (both contracts' funding
 * and debt, the last successful callback, pending batches, failed copies), whenever anything isn't healthy, with
 * values that couldn't be read or are stale marked as such. Same data as scripts/check-reactive-funding.ts.
 */
export function FundingBanner() {
  const { address } = useAccount();
  const deployer = useReadContract({ chainId, address: alonq.executor, abi: executorAbi, functionName: "DEPLOYER" });
  const isOwner = !!address && !!deployer.data && deployer.data.toLowerCase() === address.toLowerCase();
  const health = useInfraHealth();
  if (!isOwner || !health || health.status === "healthy") return null;

  return (
    <div role="status" className="mb-6 rounded-[20px] bg-butter/45 px-5 py-4 text-[14.5px] leading-relaxed">
      <strong className="font-semibold">Operator: automation {STATUS[health.status]}.</strong> Only you see this.
      <dl className="m-0 mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
        {health.items.map((i) => (
          <div key={i.key} className="contents">
            <dt className="text-muted">{i.label}</dt>
            <dd className={twMerge("m-0", i.state === "bad" && "font-semibold text-persimmon-ink", i.state === "warn" && "font-semibold", i.state === "unknown" && "italic text-muted")}>
              {i.value}
              {i.note && <span className="block text-[13px] font-normal not-italic text-muted">{i.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="m-0 mt-2 text-[13.5px] text-muted">Check from a terminal any time with pnpm check-funding.</p>
    </div>
  );
}
