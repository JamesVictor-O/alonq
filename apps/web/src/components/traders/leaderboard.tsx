"use client";

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { twMerge } from "tailwind-merge";
import { Flip, gsap, useGSAP } from "@/lib/gsap";
import { count, hold, plainPct, signedPct, tone } from "@/lib/traders/format";
import { Sparkline } from "./sparkline";
import { copyHref, profileHref, type BoardRow } from "./rows";
import { takeRows } from "./flip-state";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Columns that only fit from 2xl, beside the sidebar. */
const WIDE = "hidden 2xl:table-cell";
const th = "px-3 pb-3 pt-1 text-left text-[12.5px] font-normal text-muted";
const td = "px-3 py-4 align-middle";

/**
 * The ranked list: a table from md up, cards below. Rows stagger in on first load and move with Flip when
 * the sort, period or filters change. The whole row opens the profile (Enter or a click); arrow keys move
 * between rows; "Copy" goes straight to the vault setup.
 */
export function Leaderboard({
  rows,
  firstRank,
  period,
  pnlLabel = "PnL",
  caption,
}: {
  rows: BoardRow[];
  firstRank: number;
  period: string;
  pnlLabel?: string;
  caption: string;
}) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      if (reduced()) return;
      gsap.from("[data-row]", { opacity: 0, y: 14, duration: 0.5, stagger: 0.03, ease: "alonq", clearProps: "transform,opacity" });
    },
    { scope: root },
  );

  // Reorder: animate from where rows were before the controls changed the URL.
  useLayoutEffect(() => {
    const state = takeRows();
    if (!state || reduced()) return;
    Flip.from(state, {
      targets: root.current?.querySelectorAll("[data-flip-id]") ?? [],
      duration: 0.55,
      ease: "alonq",
      onEnter: (els) => gsap.fromTo(els, { opacity: 0 }, { opacity: 1, duration: 0.35 }),
    });
  }, [rows]);

  const open = (address: string) => router.push(profileHref(address, period));
  const onRowKey = (e: KeyboardEvent<HTMLElement>, address: string) => {
    if (e.target !== e.currentTarget) return; // keys inside the Copy link
    if (e.key === "Enter") open(address);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const sib = e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
      (sib as HTMLElement | null)?.focus();
    }
  };

  return (
    <div ref={root}>
      {/* Table, md and up */}
      {/* Table from xl (1280px: room beside the sidebar); Curve, Top stocks and Followers from 2xl. Never scrolls sideways. */}
      <div className="relative hidden overflow-hidden rounded-[24px] bg-card px-3 pt-4 xl:block">
        <table className="w-full border-collapse text-[14.5px]">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <th scope="col" className={twMerge(th, "w-12")}>#</th>
              <th scope="col" className={th}>Trader</th>
              <th scope="col" className={twMerge(th, WIDE)}>Curve</th>
              <th scope="col" className={twMerge(th, "text-right")}>{pnlLabel}</th>
              <th scope="col" className={twMerge(th, "text-right")}>Copied</th>
              <th scope="col" className={twMerge(th, "text-right")}>Win rate</th>
              <th scope="col" className={twMerge(th, "text-right")}>Max DD</th>
              <th scope="col" className={twMerge(th, "text-right")}>Hold</th>
              <th scope="col" className={twMerge(th, WIDE)}>Top stocks</th>
              <th scope="col" className={twMerge(th, "text-right", WIDE)}>Followers</th>
              <th scope="col" className={twMerge(th, "text-right")}>Copy fit</th>
              <th scope="col" className={th}>
                <span className="sr-only">Copy</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={r.address}
                data-row
                data-flip-id={`t-${r.address}`}
                tabIndex={0}
                aria-label={`${r.name}, rank ${firstRank + i}. Open profile`}
                onClick={() => open(r.address)}
                onKeyDown={(e) => onRowKey(e, r.address)}
                className="cursor-pointer border-t border-hairline outline-none transition-colors hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-plum"
              >
                <td className={twMerge(td, "tabular-nums text-muted")}>{firstRank + i}</td>
                <td className={td}>
                  <Identity row={r} />
                </td>
                <td className={twMerge(td, "text-forest", WIDE)}>
                  <Sparkline values={r.spark} label={`${r.name}'s PnL over the period`} />
                </td>
                <td className={twMerge(td, "tabular-nums text-right", tone(r.pnlPct))}>{signedPct(r.pnlPct)}</td>
                <td className={twMerge(td, "tabular-nums text-right", tone(r.copiedPnlPct))}>{signedPct(r.copiedPnlPct)}</td>
                <td className={twMerge(td, "tabular-nums text-right")}>
                  {r.winRate === null ? <span className="text-[12.5px] text-muted" title="Too few closed trades">Too few</span> : plainPct(r.winRate)}
                </td>
                <td className={twMerge(td, "tabular-nums text-right")}>{r.maxDrawdown > 0.0005 ? `−${plainPct(r.maxDrawdown, 1)}` : "0.0%"}</td>
                <td className={twMerge(td, "tabular-nums text-right whitespace-nowrap")}>{hold(r.medianHoldSec)}</td>
                <td className={twMerge(td, "text-[13px] font-medium", WIDE)}>{r.topTickers.join(" · ") || "—"}</td>
                <td className={twMerge(td, "tabular-nums text-right", WIDE)}>{count(r.followers)}</td>
                <td className={twMerge(td, "text-right")}>
                  <FitScore value={r.copyFit} />
                </td>
                <td className={twMerge(td, "text-right")}>
                  <CopyLink address={r.address} name={r.name} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Cards below xl: one column on phones, two from sm. */}
      <ol className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:hidden" aria-label={caption}>
        {rows.map((r, i) => (
          <li
            key={r.address}
            data-row
            data-flip-id={`c-${r.address}`}
            tabIndex={0}
            aria-label={`${r.name}, rank ${firstRank + i}. Open profile`}
            onClick={() => open(r.address)}
            onKeyDown={(e) => onRowKey(e, r.address)}
            className="flex min-w-0 cursor-pointer flex-col rounded-[24px] bg-card p-5 outline outline-1 outline-transparent transition-[outline-color] hover:outline-forest/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-plum"
          >
            <div className="flex items-start gap-3">
              <span className="tabular-nums pt-0.5 text-[13px] text-muted">{firstRank + i}</span>
              <div className="min-w-0 flex-1">
                <Identity row={r} />
              </div>
              <FitScore value={r.copyFit} />
            </div>
            <dl className="m-0 mb-4 mt-4 grid grid-cols-2 gap-x-5 gap-y-2 text-[14px]">
              <Stat label={pnlLabel} value={signedPct(r.pnlPct)} cls={tone(r.pnlPct)} />
              <Stat label="Copied" value={signedPct(r.copiedPnlPct)} cls={tone(r.copiedPnlPct)} />
              <Stat label="Win rate" value={r.winRate === null ? "Too few" : plainPct(r.winRate)} cls={r.winRate === null ? "text-muted" : ""} />
              <Stat label="Max DD" value={r.maxDrawdown > 0.0005 ? `−${plainPct(r.maxDrawdown, 1)}` : "0.0%"} />
              <Stat label="Hold" value={hold(r.medianHoldSec)} />
              <Stat label="Followers" value={count(r.followers)} />
            </dl>
            <div className="mt-auto flex items-center justify-between gap-3 border-t border-hairline pt-4">
              <span className="flex min-w-0 items-center gap-3">
                <Sparkline values={r.spark} className="shrink-0 text-forest" />
                <span className="truncate text-[13px] font-medium">{r.topTickers.join(" · ") || "—"}</span>
              </span>
              <CopyLink address={r.address} name={r.name} />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Identity({ row }: { row: BoardRow }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="truncate text-[15.5px] font-semibold leading-tight">{row.name}</span>
        {row.claimed && <span className="rounded-full bg-lilac/40 px-2 py-0.5 text-[11.5px] font-medium text-plum">Claimed</span>}
      </div>
      <span className="font-mono text-[12.5px] text-muted">{row.short}</span>
    </div>
  );
}

function FitScore({ value }: { value: number }) {
  return (
    <span
      className={twMerge(
        "tabular-nums inline-flex h-9 min-w-12 items-center justify-center rounded-xl bg-canvas px-2 text-[15px] font-medium",
        value >= 70 && "bg-volt/70",
      )}
      aria-label={`Copy fit ${value} out of 100`}
    >
      {value}
    </span>
  );
}

function CopyLink({ address, name }: { address: string; name: string }) {
  return (
    <Link
      href={copyHref(address)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      aria-label={`Copy ${name}`}
      className="inline-flex h-9 items-center rounded-xl bg-forest px-4 text-[13.5px] font-semibold text-volt"
    >
      Copy
    </Link>
  );
}

function Stat({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-[12.5px] text-muted">{label}</dt>
      <dd className={twMerge("tabular-nums m-0", cls)}>{value}</dd>
    </div>
  );
}
