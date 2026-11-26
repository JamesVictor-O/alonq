"use client";

import { useAccount, useReadContract } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { createPublicClient, http, parseEther, zeroAddress } from "viem";
import { isDev, reactiveLasna, reactiveMainnet } from "@/config/chains";
import { alonq } from "@/config/contracts";
import { executorAbi } from "@/config/abis";
import { fmtEth } from "@/lib/format";
import { chainId } from "@/components/app/use-vaults";

/** Same thresholds as scripts/check-reactive-funding.ts. Any debt stops all copying. */
const MIN_EXECUTOR = parseEther("0.001");
const MIN_REACTIVE = parseEther("0.1");
const reactiveChain = isDev ? reactiveLasna : reactiveMainnet;

/**
 * Owner-only: when the executor (destination gas for callbacks) or the reactive contract (REACT for react())
 * runs low or owes anything, every vault stops copying. Shown only to the wallet that deployed the executor.
 */
export function FundingBanner() {
  const { address } = useAccount();
  const deployer = useReadContract({ chainId, address: alonq.executor, abi: executorAbi, functionName: "DEPLOYER" });
  const isOwner = !!address && !!deployer.data && deployer.data.toLowerCase() === address.toLowerCase();
  const executor = useReadContract({ chainId, address: alonq.executor, abi: executorAbi, functionName: "funding", query: { enabled: isOwner, refetchInterval: 60_000 } });
  const reactive = useQuery({
    queryKey: ["reactive-funding", alonq.reactive],
    enabled: isOwner && alonq.reactive !== zeroAddress,
    refetchInterval: 60_000,
    queryFn: () =>
      createPublicClient({ chain: reactiveChain, transport: http() }).readContract({ address: alonq.reactive, abi: executorAbi, functionName: "funding" }),
  });
  if (!isOwner) return null;

  const problems: string[] = [];
  if (executor.data) {
    const [bal, debt] = executor.data;
    if (debt > 0n) problems.push(`The executor owes ${fmtEth(debt)} ETH in callback fees: copies have stopped. Send ETH, then call coverDebt().`);
    else if (bal < MIN_EXECUTOR) problems.push(`The executor has ${fmtEth(bal)} ETH for callbacks, below ${fmtEth(MIN_EXECUTOR)}. Top it up.`);
  }
  if (reactive.data) {
    const [bal, debt] = reactive.data;
    const sym = reactiveChain.nativeCurrency.symbol;
    if (debt > 0n) problems.push(`The reactive contract owes ${fmtEth(debt)} ${sym}: copies have stopped. Send ${sym}, then call coverDebt().`);
    else if (bal < MIN_REACTIVE) problems.push(`The reactive contract has ${fmtEth(bal)} ${sym}, below ${fmtEth(MIN_REACTIVE)}. Top it up.`);
  }
  if (problems.length === 0) return null;
  return (
    <div role="status" className="mb-6 rounded-[20px] bg-butter/45 px-5 py-4 text-[14.5px] leading-relaxed">
      <strong className="font-semibold">Operator: funding is low.</strong> Only you see this.
      <ul className="m-0 mt-1 pl-5">
        {problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p className="m-0 mt-1 text-[13.5px] text-muted">Check both any time with pnpm check-funding.</p>
    </div>
  );
}
