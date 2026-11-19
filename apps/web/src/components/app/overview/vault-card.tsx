"use client";

import { useState, type ReactNode } from "react";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { formatUnits } from "viem";
import { ArrowUpRight, Pause, Play, LogOut, Triangle } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { appChains } from "@/config/chains";
import { vaultAbi } from "@/config/abis";
import { fmtUsd, shortAddr } from "@/lib/format";
import { rulesText } from "../rules-text";
import { chainId, type VaultView } from "../use-vaults";

const explorer = appChains[0].blockExplorers?.default.url ?? "";
const MODES = [
  { label: "Copying", cls: "bg-volt/50 text-forest" },
  { label: "Sells only", cls: "bg-butter/50 text-forest" },
  { label: "Paused", cls: "bg-canvas text-muted" },
];
const tile = ["bg-volt", "bg-lilac", "bg-butter", "bg-mist"];

export function VaultCard({ vault: v, onChanged }: { vault: VaultView; onChanged: () => Promise<void> }) {
  const config = useConfig();
  const { chainId: walletChain } = useAccount();
  const [busy, setBusy] = useState<"pause" | "resume" | "close" | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pnl = v.value - v.netDeposits;
  const pct = v.netDeposits > 0n ? Number((pnl * 1_000_000n) / v.netDeposits) / 10_000 : 0;
  const closed = v.value === 0n && v.netDeposits === 0n;
  const mode = v.stopped
    ? { label: "Stopped", cls: "bg-persimmon/15 text-persimmon-ink" }
    : closed
      ? { label: "Closed", cls: "bg-canvas text-muted" }
      : MODES[v.mode];
  const canWrite = walletChain === chainId;

  async function run(label: "pause" | "resume" | "close", tx: () => Promise<`0x${string}`>) {
    setError(null);
    setBusy(label);
    try {
      const hash = await tx();
      await waitForTransactionReceipt(config, { hash, chainId });
      await onChanged();
    } catch (e) {
      const m = (e as { shortMessage?: string }).shortMessage ?? (e as Error).message;
      setError(/rejected|denied/i.test(m) ? "You cancelled in your wallet." : m);
    } finally {
      setBusy(null);
      setConfirmClose(false);
    }
  }
  const setMode = (mode: number) => () => writeContract(config, { chainId, address: v.address, abi: vaultAbi, functionName: "setMode", args: [mode] });
  const close = () => writeContract(config, { chainId, address: v.address, abi: vaultAbi, functionName: "closeAndWithdraw" });

  return (
    <article className="rounded-[24px] bg-card p-5 sm:p-7">
      <header className="flex flex-wrap items-start gap-4">
        <span
          className={twMerge(
            "grid size-12 shrink-0 place-items-center rounded-2xl text-[18px] font-semibold",
            tile[parseInt(v.leader.slice(2, 4), 16) % tile.length],
          )}
        >
          {(v.leaderName || "?").slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-[19px] font-semibold">{v.leaderName || shortAddr(v.leader)}</h3>
            <span className={twMerge("rounded-full px-2.5 py-0.5 text-[12px] font-medium", mode.cls)}>{mode.label}</span>
          </div>
          <p className="m-0 mt-0.5 text-[14px] text-muted">
            {v.leaderHandle && `${v.leaderHandle} · `}Vault <span className="num">{shortAddr(v.address)}</span>
          </p>
        </div>
        <div className="text-right">
          <div className="tabular-nums text-[28px] font-semibold leading-tight tracking-[-0.01em]">{fmtUsd(v.value)}</div>
          {v.netDeposits > 0n && (
            <div className={twMerge("mt-1 flex items-center justify-end gap-1 text-[13px] font-medium", pnl >= 0n ? "text-up" : "text-down")}>
              <Triangle size={9} fill="currentColor" strokeWidth={0} className={pnl >= 0n ? "" : "rotate-180"} />
              {pnl < 0n ? "−" : "+"}
              {fmtUsd(pnl < 0n ? -pnl : pnl)} ({Math.abs(pct).toFixed(2)}%)
            </div>
          )}
        </div>
      </header>

      <div className="mt-7 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section>
          <h4 className="m-0 mb-3 text-[14px] font-medium text-muted">Holdings</h4>
          <table className="w-full border-collapse text-[14.5px]">
            <thead>
              <tr className="text-left text-[12.5px] text-muted">
                <th className="pb-2 font-normal">Asset</th>
                <th className="pb-2 text-right font-normal">Amount</th>
                <th className="hidden pb-2 text-right font-normal sm:table-cell">Price</th>
                <th className="pb-2 text-right font-normal">Value</th>
              </tr>
            </thead>
            <tbody>
              {v.positions.map((p) => (
                <tr key={p.token} className="border-t border-hairline">
                  <td className="py-3 font-semibold">
                    {p.symbol}
                    {!p.fresh && <span className="ml-2 text-[12px] font-normal text-muted">market closed</span>}
                  </td>
                  <td className="tabular-nums py-3 text-right">
                    {Number(formatUnits(p.amount, p.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })}
                  </td>
                  <td className="tabular-nums hidden py-3 text-right sm:table-cell">{fmtUsd(p.price)}</td>
                  <td className="tabular-nums py-3 text-right">{fmtUsd(p.value)}</td>
                </tr>
              ))}
              <tr className="border-t border-hairline">
                <td className="py-3 font-semibold">
                  USDG <span className="ml-1 text-[12px] font-normal text-muted">cash</span>
                </td>
                <td className="tabular-nums py-3 text-right">{Number(formatUnits(v.cash, 6)).toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                <td className="tabular-nums hidden py-3 text-right sm:table-cell">$1.00</td>
                <td className="tabular-nums py-3 text-right">{fmtUsd(v.cash)}</td>
              </tr>
            </tbody>
          </table>
        </section>
        <section className="rounded-[18px] bg-canvas p-5">
          <h4 className="m-0 mb-3 text-[14px] font-medium text-muted">Rules</h4>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[14.5px] leading-snug">
            {rulesText(v.rules).map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      </div>

      {!closed && (
        <footer className="mt-6 flex flex-wrap items-center gap-3 border-t border-hairline pt-5">
          {v.mode === 2 ? (
            <Action icon={Play} disabled={!canWrite || !!busy} onClick={() => run("resume", setMode(0))}>
              {busy === "resume" ? "Resuming…" : "Resume copying"}
            </Action>
          ) : (
            <Action icon={Pause} disabled={!canWrite || !!busy || v.stopped} onClick={() => run("pause", setMode(2))}>
              {busy === "pause" ? "Pausing…" : "Pause"}
            </Action>
          )}
          <Action
            icon={LogOut}
            danger={confirmClose}
            disabled={!canWrite || !!busy}
            onClick={() => (confirmClose ? run("close", close) : setConfirmClose(true))}
          >
            {busy === "close" ? "Closing…" : confirmClose ? "Sell everything and withdraw?" : "Close and withdraw"}
          </Action>
          {confirmClose && !busy && (
            <button type="button" onClick={() => setConfirmClose(false)} className="text-[14px] text-muted underline underline-offset-4">
              Keep it
            </button>
          )}
          <a
            href={`${explorer}/address/${v.address}`}
            target="_blank"
            rel="noreferrer"
            className="ml-auto flex items-center gap-1 text-[14px] text-muted hover:text-forest"
          >
            Explorer <ArrowUpRight size={16} strokeWidth={1.6} />
          </a>
          {error && <p className="m-0 w-full text-[14px] text-persimmon-ink">{error}</p>}
        </footer>
      )}
    </article>
  );
}

function Action({
  icon: Icon,
  children,
  onClick,
  disabled,
  danger,
}: {
  icon: typeof Pause;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={twMerge(
        "flex h-11 items-center gap-2 rounded-2xl border border-hairline px-4 text-[14px] font-medium transition-colors hover:border-forest disabled:pointer-events-none disabled:opacity-45",
        danger && "border-persimmon bg-persimmon text-cream hover:border-persimmon",
      )}
    >
      <Icon size={17} strokeWidth={1.7} /> {children}
    </button>
  );
}
