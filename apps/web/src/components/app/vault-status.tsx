import { twMerge } from "tailwind-merge";
import type { VaultView } from "./use-vaults";

const MODES = [
  { label: "Copying", cls: "bg-volt/50 text-forest" },
  { label: "Sells only", cls: "bg-butter/50 text-forest" },
  { label: "Paused", cls: "bg-canvas text-muted" },
];
const tile = ["bg-volt", "bg-lilac", "bg-butter", "bg-mist"];

/** The vault's status pill: stopped and closed override the copy mode. */
export function vaultStatus(v: VaultView) {
  if (v.stopped) return { label: "Stopped", cls: "bg-persimmon/15 text-persimmon-ink" };
  if (v.value === 0n && v.netDeposits === 0n) return { label: "Closed", cls: "bg-canvas text-muted" };
  return MODES[v.mode];
}

/** The trader's initial on a tile whose color comes from their address. */
export function LeaderTile({ vault: v, className }: { vault: VaultView; className?: string }) {
  return (
    <span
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
