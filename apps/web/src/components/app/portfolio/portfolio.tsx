"use client";
import Link from "next/link";
import { useAccount } from "wagmi";
import { formatUnits, zeroAddress, type Address } from "viem";
import { ArrowRight, Banknote, ChartPie, TrendingUp, Wallet } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { Mark } from "@/components/brand/logo";
import { fmtUsd, shortAddr } from "@/lib/format";
import { totals, useVaults, type VaultView } from "../use-vaults";
import { StatCard } from "../stat-card";
import { LeaderTile, StatusLabel } from "../vault-status";
import { ShapeLoader } from "@/components/loader/shape-loader";
import { useShowLoader } from "@/components/loader/loading-area";

/** Bar and legend colors in allocation order; past these, the rest share "Other". Cash is always its own. */
const SWATCHES = ["bg-forest", "bg-volt", "bg-lilac", "bg-butter", "bg-forest-soft"];
const CASH_SWATCH = "bg-mist";

type Holding = {
  token: Address;
  symbol: string;
  amount: number;
  price: bigint;
  value: bigint;
  /** Every vault's feed for it is live (not a weekend / overnight held price). */
  live: boolean;
  /** Traders whose vaults hold it. */
  via: string[];
};

/** The same Stock Token across vaults, merged. Largest first. */
function holdings(vaults: VaultView[]): Holding[] {
  const by = new Map<string, Holding>();
  for (const v of vaults) {
    const name = v.leaderName || shortAddr(v.leader);
    for (const p of v.positions) {
      const key = p.token.toLowerCase();
      const h = by.get(key) ?? { token: p.token, symbol: p.symbol, amount: 0, price: p.price, value: 0n, live: p.mode === "live", via: [] };
      h.amount += Number(formatUnits(p.shares, p.decimals));
      h.value += p.value;
      h.live &&= p.mode === "live";
      if (!h.via.includes(name)) h.via.push(name);
      by.set(key, h);
    }
  }
  return [...by.values()].sort((a, b) => (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
}

const share = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 1_000_000n) / whole) / 10_000 : 0);
const pctText = (x: number) => (x > 0 && x < 0.1 ? "<0.1%" : `${x.toFixed(1)}%`);
const signedUsd = (x: bigint) => `${x < 0n ? "−" : x > 0n ? "+" : ""}${fmtUsd(x < 0n ? -x : x)}`;

export function Portfolio() {
  const { address } = useAccount();
  const { data, isLoading } = useVaults(address);
  // The vault list waits behind the loader: shown after 150ms, kept at least 400ms, so it never flickers.
  const showLoader = useShowLoader(isLoading);
  const waiting = isLoading || showLoader;

  return (
    <div className="mx-auto max-w-[1180px]">
      <div className="mb-7">
        <h1 data-anim="head" className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Portfolio</h1>
        <p data-anim="head" className="m-0 mt-1 text-[15px] text-muted">Everything your vaults hold, together.</p>
      </div>

      {/* The stat row stays put while the vaults load: placeholders first, then the numbers count up in place. */}
      {(isLoading || (data && data.length > 0)) && <Stats vaults={data} />}

      {waiting && (
        <div aria-busy="true" className="grid h-40 place-items-center">
          {showLoader && <ShapeLoader label="Loading your vaults" />}
        </div>
      )}

      {!waiting && data && data.length === 0 && (
        <section data-anim="card" className="flex flex-col items-center rounded-[24px] bg-card px-6 py-16 text-center">
          <Mark className="mb-6 h-16 w-auto" />
          <h2 className="m-0 mb-2 text-[22px] font-semibold">Nothing here yet</h2>
          <p className="m-0 mb-8 max-w-[46ch] text-[15px] leading-relaxed text-muted">
            Your portfolio fills in as your vaults copy trades. Follow a trader to get started.
          </p>
          <Link href="/traders" className="flex h-12 items-center gap-2 rounded-full bg-forest px-6 text-[15px] font-semibold text-volt">
            Follow a trader
          </Link>
        </section>
      )}

      {!waiting && data && data.length > 0 && <Body vaults={data} />}
    </div>
  );
}

/** Totals across vaults. Vault value is the contract's own sum; allocation uses it as the whole so shares add up with cash. */
function sums(vaults: VaultView[]) {
  const t = totals(vaults);
  const cash = vaults.reduce((a, v) => a + v.cash, 0n);
  const list = holdings(vaults);
  const invested = list.reduce((a, h) => a + h.value, 0n);
  return { t, cash, list, invested, whole: t.value > 0n ? t.value : invested + cash };
}

/** The four numbers; null values (placeholders) while the vaults load. */
function Stats({ vaults }: { vaults: VaultView[] | undefined }) {
  const s = vaults ? sums(vaults) : null;
  return (
    <section className="mb-8 grid grid-cols-2 gap-4 xl:grid-cols-4">
      <StatCard icon={Wallet} label="Total value" value={s ? fmtUsd(s.t.value) : null} />
      <StatCard icon={ChartPie} label="In stocks" value={s ? fmtUsd(s.invested) : null} note={s ? `${pctText(share(s.invested, s.whole))} of your portfolio` : null} />
      <StatCard icon={Banknote} label="Cash" value={s ? fmtUsd(s.cash) : null} note="USDG waiting for the next copied buy" />
      <StatCard
        icon={TrendingUp}
        label="Profit"
        value={s ? signedUsd(s.t.pnl) : null}
        delta={s && s.t.deposits > 0n ? s.t.pct : undefined}
        note={s ? `On ${fmtUsd(s.t.deposits)} deposited` : null}
      />
    </section>
  );
}

function Body({ vaults }: { vaults: VaultView[] }) {
  const { cash, list, whole } = sums(vaults);

  const top = list.slice(0, SWATCHES.length);
  const rest = list.slice(SWATCHES.length).reduce((a, h) => a + h.value, 0n);
  const segments = [
    ...top.map((h, i) => ({ key: h.token as string, label: h.symbol, value: h.value, cls: SWATCHES[i] })),
    ...(rest > 0n ? [{ key: "other", label: "Other", value: rest, cls: "bg-hairline" }] : []),
    ...(cash > 0n ? [{ key: "cash", label: "Cash (USDG)", value: cash, cls: CASH_SWATCH }] : []),
  ].filter((s) => s.value > 0n);

  const live = vaults.filter((v) => !(v.value === 0n && v.netDeposits === 0n));
  const closed = vaults.filter((v) => v.value === 0n && v.netDeposits === 0n);

  return (
    <>
      <section data-anim="card" className="mb-8 rounded-[24px] bg-card p-5 sm:p-7">
        <h2 className="m-0 mb-5 text-[19px] font-semibold">Allocation</h2>
        {segments.length === 0 ? (
          <p className="m-0 text-[15px] text-muted">Nothing deposited right now.</p>
        ) : (
          <>
            <div className="flex h-4 w-full gap-[3px] overflow-hidden rounded-full" role="img" aria-label="Allocation by asset">
              {segments.map((s) => (
                <span key={s.key} data-anim="seg" className={twMerge("h-full min-w-[3px] first:rounded-l-full last:rounded-r-full", s.cls)} style={{ flexGrow: Number(s.value) }} />
              ))}
            </div>
            <ul className="m-0 mt-5 grid list-none grid-cols-2 gap-x-6 gap-y-3 p-0 sm:grid-cols-3 lg:grid-cols-4">
              {segments.map((s) => (
                <li key={s.key} className="flex min-w-0 items-center gap-2.5 text-[14.5px]">
                  <span className={twMerge("size-3 shrink-0 rounded-[4px]", s.cls)} />
                  <span className="truncate font-medium">{s.label}</span>
                  <span className="tabular-nums ml-auto text-muted">{pctText(share(s.value, whole))}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section data-anim="card" className="mb-8 rounded-[24px] bg-card p-5 sm:p-7">
        <h2 className="m-0 mb-1 text-[19px] font-semibold">Holdings</h2>
        <p className="m-0 mb-4 text-[14px] text-muted">Each Stock Token across all your vaults, at the oracle price.</p>
        {list.length === 0 ? (
          <p className="m-0 py-4 text-[15px] text-muted">No stocks yet. Your vaults buy when the traders you follow do.</p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full min-w-[520px] border-collapse text-[14.5px]">
              <thead>
                <tr className="text-left text-[12.5px] text-muted">
                  <th className="pb-2 font-normal">Asset</th>
                  <th className="pb-2 text-right font-normal">Shares</th>
                  <th className="hidden pb-2 text-right font-normal md:table-cell">Price</th>
                  <th className="pb-2 text-right font-normal">Value</th>
                  <th className="pb-2 text-right font-normal">Share</th>
                  <th className="hidden pb-2 pl-6 font-normal lg:table-cell">Copied from</th>
                </tr>
              </thead>
              <tbody>
                {list.map((h) => (
                  <tr key={h.token} data-anim="row" className="border-t border-hairline">
                    <td className="py-3">
                      <Link href={`/stocks/${h.symbol}`} className="font-semibold hover:underline hover:underline-offset-4">
                        {h.symbol}
                      </Link>
                      {!h.live && <span className="ml-2 text-[12px] text-muted">last real price</span>}
                    </td>
                    <td className="tabular-nums py-3 text-right">{h.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                    <td className="tabular-nums hidden py-3 text-right md:table-cell">{fmtUsd(h.price)}</td>
                    <td className="tabular-nums py-3 text-right">{fmtUsd(h.value)}</td>
                    <td className="tabular-nums py-3 text-right text-muted">{pctText(share(h.value, whole))}</td>
                    <td className="hidden max-w-[260px] truncate py-3 pl-6 text-muted lg:table-cell">{h.via.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section data-anim="card" className="rounded-[24px] bg-card p-5 sm:p-7">
        <h2 className="m-0 mb-1 text-[19px] font-semibold">Your vaults</h2>
        <p className="m-0 mb-4 text-[14px] text-muted">How each vault is doing since you funded it. Open one to deposit, withdraw, change its rules or pause it.</p>
        <ul className="m-0 flex list-none flex-col p-0">
          {live.map((v) => {
            const pnl = v.value - v.netDeposits;
            const pct = share(pnl < 0n ? -pnl : pnl, v.netDeposits);
            return (
              <li key={v.address} data-anim="row" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline py-4 first:border-t-0 first:pt-0">
                <LeaderTile vault={v} className="size-10 rounded-xl text-[15px]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/vaults/${v.address}`} className="truncate font-semibold hover:underline hover:underline-offset-4">
                      {v.leaderName || shortAddr(v.leader)}
                    </Link>
                    <StatusLabel vault={v} />
                  </div>
                  <p className="m-0 mt-0.5 text-[13px] text-muted">
                    {fmtUsd(v.netDeposits)} deposited · {pctText(share(v.value, whole))} of portfolio
                  </p>
                </div>
                <div className="ml-auto text-right">
                  <div data-count="" className="tabular-nums text-[17px] font-semibold">{fmtUsd(v.value)}</div>
                  {v.netDeposits > 0n && (
                    <div className={twMerge("tabular-nums text-[13px] font-medium", pnl >= 0n ? "text-up" : "text-down")}>
                      {signedUsd(pnl)} ({pct.toFixed(2)}%)
                    </div>
                  )}
                </div>
                <VaultLink href={`/vaults/${v.address}`} label="Manage vault" />
              </li>
            );
          })}
        </ul>
        {live.length === 0 && <p className="m-0 text-[15px] text-muted">You have no open vaults.</p>}

        {closed.length > 0 && (
          <>
            <h3 className="m-0 mb-1 mt-8 text-[15px] font-semibold">Closed vaults</h3>
            <p className="m-0 mb-3 text-[13.5px] text-muted">Emptied and withdrawn. Their history and rules are still on the vault page.</p>
            <ul className="m-0 flex list-none flex-col p-0">
              {closed.map((v) => (
                <li key={v.address} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline py-3 first:border-t-0">
                  <LeaderTile vault={v} className="size-9 rounded-xl text-[14px]" />
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <span className="truncate font-semibold">{v.leaderName || (v.leader !== zeroAddress ? shortAddr(v.leader) : "No trader")}</span>
                    <StatusLabel vault={v} />
                    <span className="font-mono text-[12.5px] text-muted">{shortAddr(v.address)}</span>
                  </div>
                  <VaultLink href={`/vaults/${v.address}`} label="View vault" />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}

/** The way into a vault's own page, where it's managed. */
function VaultLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-2xl border-2 border-forest px-4 text-[14px] font-semibold hover:bg-forest hover:text-volt"
    >
      {label} <ArrowRight size={16} strokeWidth={1.8} />
    </Link>
  );
}
