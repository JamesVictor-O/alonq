import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { fmtUsd, shortAddr } from "@/lib/format";
import { ruleSentences } from "@/lib/copy/rules";
import { HoldingsTable } from "../holdings-table";
import type { VaultView } from "../use-vaults";
import { LeaderTile, StatusLabel, pnlOf } from "../vault-status";

/** A vault on Overview: what it's worth, what it holds and its rules. Managing it happens on its own page. */
export function VaultCard({ vault: v }: { vault: VaultView }) {
  const { pnl, pct } = pnlOf(v);
  const href = `/vaults/${v.address}`;
  return (
    <article data-anim="card" className="rounded-[24px] bg-card p-5 sm:p-7">
      <header className="flex flex-wrap items-start gap-4">
        <LeaderTile vault={v} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-[19px] font-semibold">
              <Link href={href} className="underline-offset-4 hover:underline">
                {v.leaderName || shortAddr(v.leader)}
              </Link>
            </h3>
            <StatusLabel vault={v} />
          </div>
          <p className="m-0 mt-0.5 text-[14px] text-muted">
            {v.leaderHandle && `${v.leaderHandle} · `}Vault <span className="num">{shortAddr(v.address)}</span>
          </p>
        </div>
        <div className="text-right">
          <div data-count="" className="tabular-nums text-[28px] font-semibold leading-tight tracking-[-0.01em]">{fmtUsd(v.value)}</div>
          {v.netDeposits > 0n && (
            <div className={twMerge("tabular-nums mt-1 text-[13px] font-medium", pnl < 0n ? "text-persimmon-ink" : "text-up")}>
              {pnl < 0n ? "−" : "+"}
              {fmtUsd(pnl < 0n ? -pnl : pnl)} ({pnl < 0n ? "−" : "+"}
              {Math.abs(pct).toFixed(2)}%)
            </div>
          )}
        </div>
      </header>

      <div className="mt-7 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section>
          <h4 className="m-0 mb-3 text-[14px] font-medium text-muted">Holdings</h4>
          <HoldingsTable vault={v} />
        </section>
        <section className="rounded-[18px] bg-canvas p-5">
          <h4 className="m-0 mb-3 text-[14px] font-medium text-muted">Rules</h4>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[14.5px] leading-snug">
            {ruleSentences(v.rules).map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      </div>

      <footer className="mt-6 flex border-t border-hairline pt-5">
        <Link href={href} className="ml-auto inline-flex h-11 items-center gap-2 rounded-2xl border-2 border-forest px-5 text-[14.5px] font-semibold hover:bg-forest hover:text-volt">
          Manage vault <ArrowRight size={17} strokeWidth={1.8} />
        </Link>
      </footer>
    </article>
  );
}
