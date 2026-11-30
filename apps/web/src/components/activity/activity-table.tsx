"use client";

import { ArrowUpRight } from "lucide-react";
import { twMerge } from "tailwind-merge";
import type { Address } from "viem";
import { describe, type ActivityRow } from "@/lib/copy/activity";
import { shortAddr } from "@/lib/format";
import { explorer } from "@/components/copy/ui";
import { ShapeLoader } from "@/components/loader/shape-loader";
import { useShowLoader } from "@/components/loader/loading-area";

const time = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * One row per trade the vault saw, newest first: time, leader, side, stock, the leader's size, your result
 * and the transaction. Results are text first; colour only backs them up.
 */
export function ActivityTable({
  rows,
  names,
  filters,
  showVault,
  empty,
  loading,
  error,
}: {
  rows: ActivityRow[] | undefined;
  /** Display names by lower-cased leader address. */
  names: Record<string, string>;
  /** Each vault's trade-size filter (lower-cased vault address), so a filtered skip can name it. */
  filters?: Record<string, bigint>;
  showVault?: (vault: Address) => string;
  empty: string;
  loading?: boolean;
  error?: string | null;
}) {
  // While the first rows load: the loader after 150ms, then kept at least 400ms (no flash, no flicker).
  const waiting = !!loading && !rows && !error;
  const showLoader = useShowLoader(waiting);
  if (error)
    return (
      <p className="m-0 rounded-2xl bg-butter/40 px-4 py-3 text-[14px]">
        Activity is unavailable right now ({error.replace(/\.$/, "")}). Balances, holdings and rules on this page are read straight from the
        chain, so they&apos;re current.
      </p>
    );
  if (waiting || showLoader)
    return (
      <div aria-busy="true" className="grid min-h-[160px] place-items-center">
        {showLoader && <ShapeLoader label="Loading activity" />}
      </div>
    );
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
            <th scope="col" className="pb-2 text-right font-normal">Transactions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const leaderName = r.leader ? (names[r.leader.toLowerCase()] ?? shortAddr(r.leader)) : "The leader";
            const d = describe(r, leaderName, filters?.[r.vault.toLowerCase()]);
            return (
              <tr key={r.id} data-anim="row" className="border-t border-hairline align-top">
                <td className="tabular-nums whitespace-nowrap py-3 text-muted">{time.format(new Date(r.time * 1000))}</td>
                {showVault && <td className="py-3">{showVault(r.vault)}</td>}
                <td className="py-3">{r.leader ? leaderName : "—"}</td>
                <td className="py-3 font-medium">{d.side ?? "—"}</td>
                <td className="py-3 font-semibold">{d.stock ?? "—"}</td>
                <td className="tabular-nums py-3 text-right">{d.leaderSize ?? "—"}</td>
                <td className={twMerge("py-3 pl-6 font-medium", d.tone === "copied" ? "text-forest" : d.tone === "stop" ? "text-persimmon-ink" : d.tone === "transfer" ? "text-muted" : "text-body")}>{d.result}</td>
                <td className="whitespace-nowrap py-3 text-right">
                  <span className="inline-flex flex-col items-end gap-1">
                    {r.originTx && /^0x[0-9a-fA-F]{64}$/.test(r.originTx) && <TxA hash={r.originTx} label="Leader" />}
                    {r.tx && <TxA hash={r.tx} label="Vault" />}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TxA({ hash, label }: { hash: string; label: string }) {
  return (
    <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" aria-label={`${label} transaction ${hash}`} className="inline-flex items-center gap-0.5 text-[12.5px] font-medium underline underline-offset-4">
      {label} <span className="font-mono text-[11.5px] text-muted">{hash.slice(0, 6)}…</span>
      <ArrowUpRight size={13} strokeWidth={2} aria-hidden="true" />
    </a>
  );
}
