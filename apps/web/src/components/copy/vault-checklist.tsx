"use client";

import { useEffect, useRef, useState } from "react";
import { useReadContracts } from "wagmi";
import type { Address } from "viem";
import { Check } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { gsap } from "@/lib/gsap";
import { alonq } from "@/config/contracts";
import { executorAbi, usdgAbi, vaultAbi } from "@/config/abis";
import { chainId } from "@/components/app/use-vaults";
import { sameRules, type Rules } from "@/lib/copy/rules";
import type { LeaderSummary } from "./copy-panel";

const TICK_MS = 420;

/**
 * What the new vault looks like onchain, read back item by item: it exists, holds the deposit, stores the
 * rules, and the executor has it on the trader's follower list. Items tick in order, each once confirmed.
 */
export function VaultChecklist({ vault, leader, deposit, rules }: { vault: Address; leader: LeaderSummary; deposit: bigint; rules: Rules }) {
  const reads = useReadContracts({
    contracts: [
      { chainId, address: vault, abi: vaultAbi, functionName: "owner" },
      { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: [vault] },
      { chainId, address: vault, abi: vaultAbi, functionName: "rules" },
      { chainId, address: alonq.executor, abi: executorAbi, functionName: "leaderOf", args: [vault] },
    ],
    query: { refetchInterval: (q) => (q.state.data?.every((r) => r.status === "success") ? false : 2000) },
  });
  const d = reads.data;
  const confirmed = [
    !!d?.[0]?.result,
    (d?.[1]?.result ?? 0n) >= deposit,
    !!d?.[2]?.result && sameRules(d[2].result as Rules, rules),
    (d?.[3]?.result as Address | undefined)?.toLowerCase() === leader.address.toLowerCase(),
  ];
  const items = ["Vault created", "Funded", "Rules saved", `Listening for ${leader.name}'s next trade`];

  // Tick in sequence: item i shows once it's confirmed and item i − 1 has ticked.
  const [ticked, setTicked] = useState(0);
  const next = ticked < items.length && confirmed[ticked];
  useEffect(() => {
    if (!next) return;
    const id = setTimeout(() => setTicked((t) => t + 1), TICK_MS);
    return () => clearTimeout(id);
  }, [next, ticked]);

  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current?.children[ticked - 1]?.querySelector("[data-tick]");
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(el, { scale: 0.4, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.35, ease: "back.out(2.2)" });
  }, [ticked]);

  return (
    <ol ref={list} aria-live="polite" className="m-0 flex list-none flex-col gap-2 p-0">
      {items.map((label, i) => {
        const done = i < ticked;
        return (
          <li key={label} className={twMerge("flex items-center gap-3 rounded-2xl border-2 px-4 py-3 text-[15px]", done ? "border-forest" : "border-hairline text-muted")}>
            <span className={twMerge("grid size-7 shrink-0 place-items-center rounded-full", done ? "bg-forest text-volt" : "border border-line")}>
              {done && (
                <span data-tick>
                  <Check size={15} strokeWidth={2.6} aria-hidden="true" />
                </span>
              )}
            </span>
            <span className={done ? "font-semibold text-forest" : ""}>{label}</span>
            <span className="sr-only">{done ? "confirmed" : "waiting"}</span>
          </li>
        );
      })}
    </ol>
  );
}
