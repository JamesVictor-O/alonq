"use client";

import { twMerge } from "tailwind-merge";
import type { VaultView } from "./use-vaults";
import { useInfraHealth } from "./infra-health";

const tile = ["bg-volt", "bg-lilac", "bg-butter", "bg-mist"];

export type Status = "Copying" | "Paused" | "Stopped" | "Closed";

/** Stopped (the stop-loss fired) and Closed override the copy mode; SellsOnly and Paused both read "Paused". */
export function vaultStatus(v: Pick<VaultView, "stopped" | "value" | "netDeposits" | "mode">): Status {
  if (v.stopped) return "Stopped";
  if (v.value === 0n && v.netDeposits === 0n) return "Closed";
  return v.mode === 0 ? "Copying" : "Paused";
}

/** The status as text in a bordered label: no dots, and never colour alone. */
export function StatusLabel({ vault, className }: { vault: Pick<VaultView, "stopped" | "value" | "netDeposits" | "mode">; className?: string }) {
  // "Copying" only when the automation is known to be running: stopped, unverified (or not yet checked) and late
  // copies each say so. The owner's own pause and the stop-loss show as they are.
  const health = useInfraHealth();
  const own = vaultStatus(vault);
  const stopped = own === "Copying" && health?.copyingStopped === true;
  const s: Status = stopped ? "Paused" : own;
  const qualifier =
    own !== "Copying" ? null : !health ? "checking" : health.copyingStopped ? "automation" : health.unverified ? "unverified" : health.delayed ? "delayed" : null;
  return (
    <span
      className={twMerge(
        "rounded-lg border-2 px-2 py-0.5 text-[12px] font-semibold leading-tight",
        s === "Copying" && "border-forest text-forest",
        s === "Paused" && "border-line text-body",
        s === "Stopped" && "border-persimmon text-persimmon-ink",
        s === "Closed" && "border-line text-muted",
        className,
      )}
    >
      {qualifier ? `${s} · ${qualifier}` : s}
    </span>
  );
}

/** Profit since funding, and its percentage of net deposits. */
export function pnlOf(v: Pick<VaultView, "value" | "netDeposits">) {
  const pnl = v.value - v.netDeposits;
  const pct = v.netDeposits > 0n ? Number((pnl * 1_000_000n) / v.netDeposits) / 10_000 : 0;
  return { pnl, pct };
}

/** The trader's initial on a tile whose color comes from their address. */
export function LeaderTile({ vault: v, className }: { vault: Pick<VaultView, "leader" | "leaderName">; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={twMerge(
        "grid size-12 shrink-0 place-items-center rounded-2xl text-[18px] font-semibold",
        tile[parseInt(v.leader.slice(2, 4), 16) % tile.length],
        className,
      )}
    >
      {(v.leaderName || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}
