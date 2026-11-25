"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAccount, useReadContract } from "wagmi";
import { alonq } from "@/config/contracts";
import { leaderRegistryAbi } from "@/config/abis";
import { chainId, useVaults } from "@/components/app/use-vaults";
import { CopyPanel, type LeaderSummary } from "./copy-panel";

const button = "inline-flex h-12 items-center rounded-2xl bg-forest px-6 text-[15px] font-semibold text-volt";

/**
 * The profile's call to action. "Copy this trader" opens the setup panel (also from ?copy=1, so it can be
 * linked); "Manage vault" when this wallet already copies them; disabled when the trader hasn't opted in
 * through LeaderRegistry, because a vault can't follow them (AlonqExecutor reverts LeaderNotListed).
 */
export function CopyEntry({ leader }: { leader: LeaderSummary }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { address } = useAccount();
  const registry = useReadContract({ chainId, address: alonq.leaderRegistry, abi: leaderRegistryAbi, functionName: "leaders", args: [leader.address] });
  const vaults = useVaults(address);
  const listed = registry.data?.[3];
  const existing = vaults.data?.find((v) => v.leader.toLowerCase() === leader.address.toLowerCase() && !v.stopped);

  const wantsPanel = params.get("copy") === "1";
  const setParam = (on: boolean) => {
    const q = new URLSearchParams(params.toString());
    if (on) q.set("copy", "1");
    else q.delete("copy");
    router.replace(`${pathname}${q.size ? `?${q}` : ""}`, { scroll: false });
  };

  // A copy link for someone who can't (or already does) copy this trader just shows the profile.
  const blocked = listed === false || !!existing;
  useEffect(() => {
    if (wantsPanel && blocked) setParam(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsPanel, blocked]);

  if (existing) {
    return (
      <Link href={`/vaults/${existing.address}`} className={button}>
        Manage vault
      </Link>
    );
  }
  if (listed === false) {
    return (
      <div className="flex max-w-[34ch] flex-col items-start gap-2 xl:items-end xl:text-right">
        <button type="button" disabled aria-describedby="not-listed" className={`${button} opacity-40`}>
          Copy this trader
        </button>
        <p id="not-listed" className="m-0 text-[13.5px] leading-snug text-muted">
          This trader hasn&apos;t opted in to be copied yet.
        </p>
      </div>
    );
  }
  return (
    <>
      <button type="button" disabled={registry.isLoading} onClick={() => setParam(true)} className={`${button} disabled:opacity-60`}>
        Copy this trader
      </button>
      <CopyPanel open={wantsPanel && listed === true} onClose={() => setParam(false)} leader={leader} mode={{ kind: "create" }} />
    </>
  );
}
