"use client";

import Link from "next/link";
import { useAccount } from "wagmi";
import { Plus, Triangle, Wallet, PiggyBank, TrendingUp, Users } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { Mark } from "@/components/brand/logo";
import { fmtUsd } from "@/lib/format";
import { totals, useVaults } from "../use-vaults";
import { VaultCard } from "./vault-card";

export function Overview() {
  const { address } = useAccount();
  const { data, isLoading, refetch } = useVaults(address);
  const t = totals(data);
  const leaders = new Set(data?.map((v) => v.leader.toLowerCase())).size;

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Overview</h1>
          <p className="m-0 mt-1 text-[15px] text-muted">Your vaults and what they hold, live from the chain.</p>
        </div>
        <Link href="/app/follow" className="flex h-12 items-center gap-2 rounded-2xl bg-forest px-5 text-[15px] font-semibold text-volt">
          <Plus size={18} strokeWidth={2} /> Follow a trader
        </Link>
      </div>

      {isLoading && <div className="h-40 animate-pulse rounded-[24px] bg-card" />}

      {data && data.length === 0 && (
        <section className="flex flex-col items-center rounded-[24px] bg-card px-6 py-16 text-center">
          <Mark className="mb-6 h-16 w-auto" />
          <h2 className="m-0 mb-2 text-[22px] font-semibold">You&apos;re not following anyone yet</h2>
          <p className="m-0 mb-8 max-w-[46ch] text-[15px] leading-relaxed text-muted">
            Pick a trader, set how much and your rules, and your own vault copies their Stock Token trades in about a
            second. You can withdraw everything at any time.
          </p>
          <Link href="/app/follow" className="flex h-12 items-center gap-2 rounded-full bg-forest px-6 text-[15px] font-semibold text-volt">
            Follow a trader
          </Link>
        </section>
      )}

      {data && data.length > 0 && (
        <>
          <section className="mb-8 grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Stat icon={Wallet} label="Total value" value={fmtUsd(t.value)} />
            <Stat icon={PiggyBank} label="Deposited" value={fmtUsd(t.deposits)} />
            <Stat
              icon={TrendingUp}
              label="Profit"
              value={`${t.pnl < 0n ? "−" : ""}${fmtUsd(t.pnl < 0n ? -t.pnl : t.pnl)}`}
              delta={t.deposits > 0n ? t.pct : undefined}
            />
            <Stat icon={Users} label="Following" value={`${leaders} trader${leaders === 1 ? "" : "s"}`} />
          </section>

          <h2 className="m-0 mb-4 text-[22px] font-semibold">Vaults</h2>
          <div className="flex flex-col gap-5">
            {data.map((v) => (
              <VaultCard key={v.address} vault={v} onChanged={refetch} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ icon: Icon, label, value, delta }: { icon: typeof Wallet; label: string; value: string; delta?: number }) {
  const up = (delta ?? 0) >= 0;
  return (
    <div className="rounded-[20px] bg-card p-5">
      <div className="mb-4 flex items-center gap-2 text-[14px] text-muted">
        <span className="grid size-9 place-items-center rounded-xl bg-canvas text-forest">
          <Icon size={18} strokeWidth={1.6} />
        </span>
        {label}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="tabular-nums text-[22px] font-semibold tracking-[-0.01em] sm:text-[26px]">{value}</span>
        {delta !== undefined && (
          <span className={twMerge("flex items-center gap-1 text-[13px] font-medium", up ? "text-up" : "text-down")}>
            <Triangle size={9} fill="currentColor" strokeWidth={0} className={up ? "" : "rotate-180"} />
            {Math.abs(delta).toFixed(2)}%
          </span>
        )}
      </div>
    </div>
  );
}
