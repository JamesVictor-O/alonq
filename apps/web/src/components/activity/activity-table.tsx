"use client";

import { ArrowUpRight } from "lucide-react";
import { twMerge } from "tailwind-merge";
import type { Address } from "viem";
import { describe, type ActivityRow } from "@/lib/copy/activity";
import { shortAddr } from "@/lib/format";
import { explorer } from "@/components/copy/ui";

const time = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * One row per trade the vault saw, newest first: time, leader, side, stock, the leader's size, your result
 * and the transaction. Results are text first; colour only backs them up.
 */
export function ActivityTable({
  rows,
  names,
  showVault,
  empty,
  loading,
  error,
}: {
  rows: ActivityRow[] | undefined;
  /** Display names by lower-cased leader address. */
  names: Record<string, string>;
  showVault?: (vault: Address) => string;
  empty: string;
  loading?: boolean;
  error?: string | null;
}) {
  if (error) return <p className="m-0 rounded-2xl bg-butter/40 px-4 py-3 text-[14px]">{error} Activity shows up once the indexer is running.</p>;
  if (loading && !rows) return <div className="h-24 animate-pulse rounded-2xl bg-canvas" />;
  if (!rows || rows.length === 0) return <p className="m-0 py-6 text-center text-[15px] text-muted">{empty}</p>;
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[760px] border-collapse text-[14px]">
        <caption className="sr-only">Copy activity, newest first</caption>
        <thead>
          <tr className="text-left text-[12.5px] text-muted">
            <th scope="col" className="pb-2 font-normal">Time</th>
            {showVault && <th scope="col" className="pb-2 font-normal">Vault</th>}
            <th scope="col" className="pb-2 font-normal">Leader</th>
            <th scope="col" className="pb-2 font-normal">Side</th>
            <th scope="col" className="pb-2 font-normal">Stock</th>
            <th scope="col" className="pb-2 text-right font-normal">Leader&apos;s size</th>
            <th scope="col" className="pb-2 pl-6 font-normal">Your result</th>
            <th scope="col" className="pb-2 text-right font-normal">Tx</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const d = describe(r);
            return (
              <tr key={r.id} className="border-t border-hairline align-top">
                <td className="tabular-nums whitespace-nowrap py-3 text-muted">{time.format(new Date(r.time * 1000))}</td>
                {showVault && <td className="py-3">{showVault(r.vault)}</td>}
                <td className="py-3">{r.leader ? names[r.leader.toLowerCase()] ?? shortAddr(r.leader) : "—"}</td>
                <td className="py-3 font-medium">{d.side ?? "—"}</td>
                <td className="py-3 font-semibold">{d.stock ?? "—"}</td>
                <td className="tabular-nums py-3 text-right">{d.leaderSize ?? "—"}</td>
                <td className={twMerge("py-3 pl-6 font-medium", d.tone === "copied" ? "text-forest" : d.tone === "stop" ? "text-persimmon-ink" : "text-body")}>{d.result}</td>
                <td className="py-3 text-right">
                  <a href={`${explorer}/tx/${r.tx}`} target="_blank" rel="noreferrer" aria-label={`Transaction ${r.tx}`} className="inline-flex items-center gap-0.5 font-mono text-[12px] underline underline-offset-4">
                    {r.tx.slice(0, 8)}… <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
