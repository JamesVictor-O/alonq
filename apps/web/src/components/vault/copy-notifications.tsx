"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Address } from "viem";
import { describe, type ActivityRow } from "@/lib/copy/activity";
import { linkBtn } from "@/components/copy/ui";

const noSubscribe = () => () => {};
const keyFor = (vault: Address) => `alonq.notify.v1:${vault.toLowerCase()}`;

/** The plain notification text: the activity sentence up to the price detail, e.g. "Copied: bought $7.92 NVDA". */
export function notificationText(row: ActivityRow, leaderName: string, minLeaderTradeUsd?: bigint): string | null {
  if (row.kind === "transfer" || row.kind === "closed") return null;
  return describe(row, leaderName, minLeaderTradeUsd).result.split(" at $")[0].split(" · ")[0];
}

/**
 * Browser notifications for this vault's copies, skips and stop-loss (opt-in, offered only once the vault is
 * live). Only rows that arrive after opting in are announced.
 */
export function CopyNotifications({ vault, rows, leaderName, minLeaderTradeUsd }: { vault: Address; rows: ActivityRow[] | undefined; leaderName: string; minLeaderTradeUsd: bigint }) {
  const supported = useSyncExternalStore(noSubscribe, () => typeof Notification !== "undefined", () => false);
  const [since, setSince] = useState<number | null>(() => {
    try {
      const v = typeof localStorage !== "undefined" ? localStorage.getItem(keyFor(vault)) : null;
      return v ? Number(v) : null;
    } catch {
      return null;
    }
  });
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (since === null || !rows || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const r of rows) {
      if (r.time < since || seen.current.has(r.id)) continue;
      seen.current.add(r.id);
      const text = notificationText(r, leaderName, minLeaderTradeUsd);
      if (text) new Notification("ALONQ", { body: text, tag: r.id });
    }
  }, [rows, since, leaderName, minLeaderTradeUsd]);

  if (!supported) return null;
  if (since !== null && Notification.permission === "granted") {
    return <p className="m-0 text-[13.5px] text-muted">You&apos;ll get a browser notification for each copy, skip or stop-loss on this vault.</p>;
  }
  if (Notification.permission === "denied") return null;
  return (
    <button
      type="button"
      className={linkBtn}
      onClick={async () => {
        if ((await Notification.requestPermission()) !== "granted") return;
        const now = Math.floor(Date.now() / 1000);
        rows?.forEach((r) => seen.current.add(r.id));
        try {
          localStorage.setItem(keyFor(vault), String(now));
        } catch {
          /* this session only */
        }
        setSince(now);
      }}
    >
      Notify me when this vault copies or skips a trade
    </button>
  );
}
