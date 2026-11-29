"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import type { Address } from "viem";
import { shortAddr } from "@/lib/format";
import { useVaults } from "@/components/app/use-vaults";
import { ActivityTable } from "./activity-table";
import { useActivity } from "./use-activity";

/** Every vault's copy log in one place, with a filter by vault. */
export function ActivityPage() {
  const { address } = useAccount();
  const vaults = useVaults(address);
  const [filter, setFilter] = useState<Address | "all">("all");
  const list = vaults.data?.map((v) => v.address);
  const activity = useActivity(list);
  const names = Object.fromEntries((vaults.data ?? []).map((v) => [v.leader.toLowerCase(), v.leaderName || shortAddr(v.leader)]));
  const vaultName = (a: Address) => {
    const v = vaults.data?.find((x) => x.address.toLowerCase() === a.toLowerCase());
    return v ? `${v.leaderName || shortAddr(v.leader)} · ${shortAddr(v.address)}` : shortAddr(a);
  };
  const rows = activity.data?.rows.filter((r) => filter === "all" || r.vault.toLowerCase() === filter.toLowerCase());
  const leaderOf = filter === "all" ? null : vaults.data?.find((v) => v.address === filter);

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 data-anim="head" className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Activity</h1>
          <p data-anim="head" className="m-0 mt-1 text-[15px] text-muted">Every trade your vaults saw, and what they did about it.</p>
        </div>
        {vaults.data && vaults.data.length > 1 && (
          <label className="flex flex-col gap-1.5 text-[13px] text-muted">
            Vault
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as Address | "all")}
              className="h-11 rounded-2xl border-2 border-forest bg-card px-3 text-[14.5px] font-medium text-forest"
            >
              <option value="all">All vaults</option>
              {vaults.data.map((v) => (
                <option key={v.address} value={v.address}>
                  {vaultName(v.address)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <section data-anim="card" className="rounded-[24px] bg-card p-5 sm:p-7">
        {vaults.data && vaults.data.length === 0 ? (
          <div className="py-8 text-center">
            <p className="m-0 text-[17px] font-semibold">No vaults yet</p>
            <p className="m-0 mt-1 text-[15px] text-muted">Copy a trader and their trades show up here.</p>
            <Link href="/traders" className="mt-5 inline-flex h-11 items-center rounded-2xl bg-forest px-5 text-[14.5px] font-semibold text-volt">
              Find traders
            </Link>
          </div>
        ) : (
          <ActivityTable
            rows={rows}
            names={names}
            filters={Object.fromEntries((vaults.data ?? []).map((v) => [v.address.toLowerCase(), v.rules.minLeaderTradeUsd]))}
            showVault={filter === "all" && (vaults.data?.length ?? 0) > 1 ? vaultName : undefined}
            loading={vaults.isLoading || activity.isLoading}
            error={activity.error ? activity.error.message : null}
            empty={`Nothing yet. Your vault acts the next time ${leaderOf ? leaderOf.leaderName || shortAddr(leaderOf.leader) : "the trader you copy"} trades.`}
          />
        )}
      </section>
    </div>
  );
}
