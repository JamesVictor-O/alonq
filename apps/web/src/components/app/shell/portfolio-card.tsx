"use client";

import Link from "next/link";
import { useAccount } from "wagmi";
import { Triangle } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { fmtUsd } from "@/lib/format";
import { totals, useVaults } from "../use-vaults";

const today = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" });

/** Volt header, forest body: the follower's total across vaults and their profit since depositing. */
export function PortfolioCard({ onNavigate }: { onNavigate?: () => void }) {
  const { address } = useAccount();
  const { data } = useVaults(address);
  const t = totals(data);
  const up = t.pnl >= 0n;

  return (
    <Link
      href="/app/portfolio"
      onClick={onNavigate}
      className="block overflow-hidden rounded-[20px] bg-forest outline-offset-2 transition-transform hover:-translate-y-0.5"
    >
      <div className="flex items-center justify-between bg-volt px-4 py-3 text-[12.5px]">
        <span className="font-semibold">Your portfolio</span>
        <span className="text-forest/75">{today.format(new Date())}</span>
      </div>
      <div className="px-4 pb-5 pt-4 text-cream">
        <p className="m-0 text-[13px] text-mist">Total value</p>
        <div className="mt-1 flex items-end justify-between gap-2">
          <span className="tabular-nums text-[28px] font-semibold leading-none tracking-[-0.01em]">{data ? fmtUsd(t.value) : "—"}</span>
          {data && t.deposits > 0n && (
            <span className={twMerge("flex items-center gap-1 text-[13px] font-medium", up ? "text-volt" : "text-persimmon")}>
              <Triangle size={9} fill="currentColor" strokeWidth={0} className={up ? "" : "rotate-180"} />
              {Math.abs(t.pct).toFixed(2)}%
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
