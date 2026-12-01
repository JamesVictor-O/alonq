"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useReadContracts } from "wagmi";
import { formatUnits, parseUnits, type Address } from "viem";
import { Banknote, Briefcase, Users } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { alonq, devTrading } from "@/config/contracts";
import { erc20Abi, executorAbi, leaderRegistryAbi, mockVenueAbi, usdgAbi } from "@/config/abis";
import { chainId } from "@/components/app/use-vaults";
import { StatCard } from "@/components/app/stat-card";
import { Note, Segmented, TxLink, primaryBtn, linkBtn } from "@/components/copy/ui";
import { fmtUsd, shortAddr } from "@/lib/format";
import { ActivityTable } from "@/components/activity/activity-table";
import { useActivity } from "@/components/activity/use-activity";

const ZERO = "0x0000000000000000000000000000000000000000";
/** Followers' slots read at once; the executor clamps it to the list's length. */
const SLOTS = 200n;
const SELL_PCTS = [25, 50, 100] as const;

type Side = "buy" | "sell";
type Studio = { enabled: boolean; leader: Address | null; limits: { minBuyUsd: number; maxBuyUsd: number; cooldownSec: number; mintUsd: number } };

/**
 * DEV ONLY (testnet): trade the mock Stock Tokens as the testnet leader. The server signs as that leader
 * (app/api/studio, lib/studio/leader.ts), so it works from any wallet, or none, and the trades are the leader's own:
 * Reactive Network sees each one and copies it into the vaults that follow the leader. Nothing here touches a
 * follower's vault directly.
 */
export function LeaderStudio() {
  const trading = devTrading!;
  const [stock, setStock] = useState(trading.stocks[0].address);
  const [side, setSide] = useState<Side>("buy");
  // $300: a follower copying 5% gets $15, clear of the usual $5 minimum (5% of $100 lands a hair under it).
  const [usd, setUsd] = useState("300");
  const [pct, setPct] = useState<(typeof SELL_PCTS)[number]>(50);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<{ hash: string; text: string } | null>(null);

  const setup = useQuery({
    queryKey: ["studio"],
    staleTime: Infinity,
    queryFn: async () => (await (await fetch("/api/studio", { cache: "no-store" })).json()) as Studio,
  });
  const me = (setup.data?.leader ?? ZERO) as Address;
  const on = !!setup.data?.enabled && me !== ZERO;

  const reads = useReadContracts({
    allowFailure: false,
    query: { enabled: on, refetchInterval: 15_000 },
    contracts: [
      { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: [me] },
      { chainId, address: alonq.executor, abi: executorAbi, functionName: "followerCount", args: [me] },
      { chainId, address: alonq.leaderRegistry, abi: leaderRegistryAbi, functionName: "leaders", args: [me] },
      { chainId, address: alonq.executor, abi: executorAbi, functionName: "followersOf", args: [me, 0n, SLOTS] },
    ],
  });
  const holdings = useReadContracts({
    allowFailure: false,
    query: { enabled: on, refetchInterval: 15_000 },
    contracts: trading.stocks.map((s) => ({ chainId, address: s.address, abi: erc20Abi, functionName: "balanceOf", args: [me] }) as const),
  });
  const prices = useReadContracts({
    allowFailure: false,
    query: { refetchInterval: 15_000 },
    contracts: trading.stocks.map((s) => ({ chainId, address: trading.venue, abi: mockVenueAbi, functionName: "price", args: [s.address] }) as const),
  });

  const d = reads.data && holdings.data && prices.data ? reads.data : undefined;
  const [cash, followers, leader, slots] = reads.data ?? [];
  const vaults = slots?.filter((v) => v !== ZERO);
  const stocks = trading.stocks.map((s, i) => {
    const bal = holdings.data?.[i] ?? 0n;
    const price = prices.data?.[i] ?? 0n; // USDG units per whole share
    return { ...s, bal, price, value: (bal * price) / 10n ** 18n };
  });
  const refetch = () => Promise.all([reads.refetch(), holdings.refetch(), prices.refetch()]);
  const held = stocks.reduce((a, s) => a + s.value, 0n);
  const cur = stocks.find((s) => s.address === stock)!;
  const limits = setup.data?.limits;

  // The order and its checks (the server checks again).
  let usdIn = 0n;
  let usdError: string | undefined;
  try {
    usdIn = usd ? parseUnits(usd, 6) : 0n;
  } catch {
    usdError = "Enter a dollar amount.";
  }
  if (side === "buy" && !usdError && limits) {
    const n = Number(usd);
    if (!(n >= limits.minBuyUsd)) usdError = `Enter at least $${limits.minBuyUsd}.`;
    else if (n > limits.maxBuyUsd) usdError = `At most $${limits.maxBuyUsd.toLocaleString("en-US")} a trade.`;
    else if (cash !== undefined && usdIn > cash) usdError = `The leader has ${fmtUsd(cash)} of test USDG.`;
  }
  const sellAmount = (cur.bal * BigInt(pct)) / 100n;
  const shares = (x: bigint) => Number(formatUnits(x, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });
  const estShares = cur.price > 0n ? (usdIn * 10n ** 18n) / cur.price : 0n;
  const canTrade = on && !!d && !pending && (side === "buy" ? !usdError : sellAmount > 0n);

  async function act(body: object, label: string) {
    setError(null);
    setLast(null);
    setPending(label);
    try {
      const res = await fetch("/api/studio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const out = (await res.json()) as { hash?: string; text?: string; error?: string };
      if (!res.ok || !out.hash) setError(out.error ?? "That didn't go through.");
      else setLast({ hash: out.hash, text: out.text ?? "Done." });
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setPending(null);
      await refetch();
    }
  }

  const trade = () =>
    side === "buy"
      ? act({ action: "buy", token: cur.address, usd: Number(usd) }, `Buying ${fmtUsd(usdIn)} of ${cur.symbol} as the leader…`)
      : act({ action: "sell", token: cur.address, pct }, `Selling ${pct === 100 ? "all" : `${pct}%`} of the leader's ${cur.symbol}…`);

  const listed = leader?.[3] ?? false;
  const name = leader?.[0] || null;
  // What followers' vaults did with the leader's trades, from the indexer (refreshed every 15s).
  const activity = useActivity(vaults);
  const rows = activity.data?.rows.filter((r) => r.leader?.toLowerCase() === me.toLowerCase()).slice(0, 12);

  if (setup.data && !setup.data.enabled) {
    return (
      <div className="mx-auto max-w-[1180px]">
        <h1 className="m-0 mb-4 text-[30px] font-semibold tracking-[-0.015em]">Leader studio</h1>
        <Note tone="warn">The Leader studio isn&apos;t set up on this server. It needs STUDIO_LEADER_PRIVATE_KEY (the testnet leader&apos;s key) in its environment.</Note>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7">
        <div className="flex flex-wrap items-center gap-3">
          <h1 data-anim="head" className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Leader studio</h1>
          <span className="rounded-full bg-butter px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.09em]">Testnet</span>
        </div>
        <p data-anim="head" className="m-0 mt-1 max-w-[66ch] text-[15px] text-muted">
          Trade test stocks as the testnet leader{name ? `, ${name}` : ""}
          {on && (
            <>
              {" "}
              (<a href={`https://sepolia.basescan.org/address/${me}`} target="_blank" rel="noreferrer" className="font-mono text-[13.5px] underline underline-offset-4">{shortAddr(me)}</a>)
            </>
          )}
          . Every buy and sell is the leader&apos;s own onchain trade: Reactive Network picks it up and copies it into the vaults that follow them, yours included if you do. No wallet needed here.
        </p>
      </div>

      <section className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard icon={Banknote} label="Leader's test USDG" value={cash === undefined ? null : fmtUsd(cash)} count={false} />
        <StatCard icon={Briefcase} label="Leader's stocks" value={d ? fmtUsd(held) : null} count={false} />
        <StatCard
          icon={Users}
          label="Followers"
          value={followers === undefined ? null : followers.toString()}
          note={followers === undefined ? null : followers === 0n ? "Nobody to copy to yet" : "Vaults that copy these trades"}
          count={false}
        />
      </section>

      {d && !listed && <div className="mb-4"><Note tone="warn">This leader isn&apos;t listed. Its trades still happen, but they&apos;re only copied if vaults follow it.</Note></div>}
      {d && listed && followers === 0n && (
        <div className="mb-4">
          <Note tone="warn">
            No vault follows this leader yet, so nothing will be copied.{" "}
            <Link href={`/traders/${me}`} className="font-semibold underline underline-offset-4">
              Copy them
            </Link>{" "}
            first.
          </Note>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section data-anim="card" className="rounded-[24px] bg-card p-6">
          <h2 className="m-0 mb-4 text-[18px] font-semibold">The leader&apos;s test stocks</h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {stocks.map((s) => (
              <li key={s.address}>
                <button
                  type="button"
                  onClick={() => setStock(s.address)}
                  aria-pressed={s.address === stock}
                  className={twMerge(
                    "flex w-full items-center gap-4 rounded-2xl border-2 px-4 py-3 text-left transition-colors",
                    s.address === stock ? "border-forest" : "border-hairline hover:border-line",
                  )}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-canvas font-mono text-[12px] font-semibold">{s.symbol}</span>
                  <span className="flex-1">
                    <span className="block text-[15px] font-semibold">{s.symbol}</span>
                    <span className="tabular-nums block text-[13.5px] text-muted">{d ? `${fmtUsd(s.price)} a share` : "…"}</span>
                  </span>
                  <span className="text-right">
                    <span className="tabular-nums block text-[15px] font-semibold">{d ? fmtUsd(s.value) : "…"}</span>
                    <span className="tabular-nums block text-[13.5px] text-muted">{d ? `${shares(s.bal)} shares` : ""}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="m-0 mt-4 text-[13.5px] text-muted">
            Leader low on test USDG?{" "}
            <button type="button" className={linkBtn} disabled={!on || !!pending} onClick={() => act({ action: "mint" }, "Minting test USDG for the leader…")}>
              Mint {limits ? `$${limits.mintUsd.toLocaleString("en-US")}` : "more"}
            </button>
          </p>
        </section>

        <section data-anim="card" className="flex flex-col gap-5 rounded-[24px] bg-card p-6">
          <h2 className="m-0 text-[18px] font-semibold">Trade {cur.symbol} as the leader</h2>
          <Segmented
            label="Buy or sell"
            options={[
              { value: "buy", label: "Buy" },
              { value: "sell", label: "Sell" },
            ]}
            value={side}
            onChange={(v) => {
              setSide(v);
              setLast(null);
              setError(null);
            }}
          />

          {side === "buy" ? (
            <label className="flex flex-col gap-2 text-[14px] font-medium">
              Amount in USDG
              <span className={twMerge("flex h-14 items-center rounded-2xl border-2 px-4", usdError ? "border-persimmon" : "border-forest")}>
                <span className="text-[20px] text-muted">$</span>
                <input
                  inputMode="decimal"
                  value={usd}
                  onChange={(e) => setUsd(e.target.value.replace(/[^\d.]/g, ""))}
                  aria-invalid={!!usdError || undefined}
                  className="tabular-nums ml-1 w-full bg-transparent text-[22px] font-semibold outline-none"
                />
              </span>
              <span className={twMerge("text-[13.5px] font-normal", usdError ? "text-persimmon-ink" : "text-muted")}>
                {usdError ?? `About ${shares(estShares)} ${cur.symbol} at ${fmtUsd(cur.price)}`}
              </span>
            </label>
          ) : (
            <div className="flex flex-col gap-2 text-[14px] font-medium">
              How much of the leader&apos;s {cur.symbol}
              <Segmented
                label={`Share of the leader's ${cur.symbol} to sell`}
                options={SELL_PCTS.map((p) => ({ value: String(p) as `${typeof p}`, label: p === 100 ? "All" : `${p}%` }))}
                value={String(pct) as `${typeof pct}`}
                onChange={(v) => setPct(Number(v) as (typeof SELL_PCTS)[number])}
              />
              <span className="text-[13.5px] font-normal text-muted">
                {cur.bal === 0n ? `The leader doesn't hold any ${cur.symbol} yet. Buy some first.` : `${shares(sellAmount)} shares, about ${fmtUsd((sellAmount * cur.price) / 10n ** 18n)}`}
              </span>
            </div>
          )}

          <button type="button" className={primaryBtn} disabled={!canTrade} onClick={trade}>
            {pending ? "Sending…" : side === "buy" ? `Buy ${cur.symbol}` : `Sell ${cur.symbol}`}
          </button>

          <div aria-live="polite" className="flex flex-col gap-3">
            {pending && <Note>{pending} Waiting for Base Sepolia to confirm.</Note>}
            {error && <Note tone="error">{error}</Note>}
            {last && (
              <Note>
                {last.text} Followers&apos; vaults copy it at their own size, usually within seconds. <TxLink hash={last.hash} /> ·{" "}
                <Link href="/activity" className="font-semibold underline underline-offset-4">
                  Your copies in Activity
                </Link>
              </Note>
            )}
            {limits && (
              <p className="m-0 text-[13px] text-muted">
                Testnet limits: ${limits.minBuyUsd}–${limits.maxBuyUsd.toLocaleString("en-US")} a buy, one trade every {limits.cooldownSec} seconds. Each trade costs the copy engine lREACT on Reactive Network.
              </p>
            )}
          </div>
        </section>
      </div>

      <section data-anim="card" className="mt-6 rounded-[24px] bg-card p-5 sm:p-7">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="m-0 text-[18px] font-semibold">Copies of the leader&apos;s trades</h2>
          <span className="text-[13.5px] text-muted">What each follower&apos;s vault did, newest first. Refreshes every 15 seconds.</span>
        </div>
        <ActivityTable
          rows={rows}
          names={{ [me.toLowerCase()]: name ?? "Leader" }}
          showVault={(v) => `Vault ${shortAddr(v)}`}
          empty={vaults && vaults.length === 0 ? "No vault follows this leader yet." : "No copies yet. Make a trade and they show up here."}
          loading={!vaults || activity.isLoading}
          error={activity.error ? activity.error.message : null}
        />
      </section>
    </div>
  );
}
