"use client";

import Link from "next/link";
import { useAccount } from "wagmi";
import { Plus, Wallet, PiggyBank, TrendingUp, Users } from "lucide-react";
import { Mark } from "@/components/brand/logo";
import { fmtUsd } from "@/lib/format";
import { totals, useVaults } from "../use-vaults";
import { VaultCard } from "./vault-card";
import { FirstFunds } from "@/components/fund/first-funds";
import { StatCard } from "../stat-card";
import { ShapeLoader } from "@/components/loader/shape-loader";
import { useShowLoader } from "@/components/loader/loading-area";

export function Overview() {
  const { address } = useAccount();
  const { data, isLoading } = useVaults(address);
  // The vault list waits behind the loader: shown after 150ms, kept at least 400ms, so it never flickers.
  const showLoader = useShowLoader(isLoading);
  const waiting = isLoading || showLoader;
  const t = totals(data);
  const leaders = new Set(data?.map((v) => v.leader.toLowerCase())).size;

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 data-anim="head" className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Overview</h1>
          <p data-anim="head" className="m-0 mt-1 text-[15px] text-muted">Your vaults and what they hold, live from the chain.</p>
        </div>
        <Link href="/traders" className="flex h-12 items-center gap-2 rounded-2xl bg-forest px-5 text-[15px] font-semibold text-volt">
          <Plus size={18} strokeWidth={2} /> Copy a trader
        </Link>
      </div>

      {/* The stat row stays put while the vaults load: placeholders first, then the numbers count up in place. */}
      {(isLoading || (data && data.length > 0)) && (
        <section className="mb-8 grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatCard icon={Wallet} label="Total value" value={data ? fmtUsd(t.value) : null} />
          <StatCard icon={PiggyBank} label="Deposited" value={data ? fmtUsd(t.deposits) : null} />
          <StatCard
            icon={TrendingUp}
            label="Profit"
            value={data ? `${t.pnl < 0n ? "−" : ""}${fmtUsd(t.pnl < 0n ? -t.pnl : t.pnl)}` : null}
            delta={data && t.deposits > 0n ? t.pct : undefined}
          />
          <StatCard icon={Users} label="Following" value={data ? `${leaders} trader${leaders === 1 ? "" : "s"}` : null} count={false} />
        </section>
      )}

      {waiting && (
        <div aria-busy="true" className="grid h-40 place-items-center">
          {showLoader && <ShapeLoader label="Loading your vaults" />}
        </div>
      )}

      {!waiting && data && data.length === 0 && <FirstFunds />}

      {!waiting && data && data.length === 0 && (
        <section data-anim="card" className="flex flex-col items-center rounded-[24px] bg-card px-6 py-16 text-center">
          <Mark className="mb-6 h-16 w-auto" />
          <h2 className="m-0 mb-2 text-[22px] font-semibold">You&apos;re not following anyone yet</h2>
          <p className="m-0 mb-8 max-w-[46ch] text-[15px] leading-relaxed text-muted">
            Pick a trader, set how much and your rules, and your own vault copies their Stock Token trades in about a
            second. You can withdraw everything at any time.
          </p>
          <Link href="/traders" className="flex h-12 items-center gap-2 rounded-full bg-forest px-6 text-[15px] font-semibold text-volt">
            Find a trader
          </Link>
          <form action="/traders/go" method="get" className="mt-6 flex w-full max-w-[440px] flex-col gap-2 text-left">
            <label htmlFor="paste-leader" className="text-[13.5px] text-muted">
              Or paste a trader&apos;s address to copy them
            </label>
            <div className="flex gap-2">
              <input
                id="paste-leader"
                name="q"
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="0x…, name.eth or @handle"
                className="h-11 min-w-0 flex-1 rounded-2xl border-2 border-hairline bg-card px-4 text-[14.5px] outline-none focus:border-forest"
              />
              <input type="hidden" name="copy" value="1" />
              <button type="submit" className="h-11 rounded-2xl border-2 border-forest px-4 text-[14.5px] font-semibold">
                Open
              </button>
            </div>
          </form>
        </section>
      )}

      {!waiting && data && data.length > 0 && (
        <>
          <h2 className="m-0 mb-4 text-[22px] font-semibold">Vaults</h2>
          <div className="flex flex-col gap-5">
            {data.map((v) => (
              <VaultCard key={v.address} vault={v} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
