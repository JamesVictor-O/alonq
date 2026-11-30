"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useAccount, useConfig, useReadContract } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { formatUnits, parseEventLogs, zeroAddress, type Address, type TransactionReceipt } from "viem";
import { ArrowUpRight, Pause, Pencil, Play, Plus, LogOut } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { alonq } from "@/config/contracts";
import { leaderRegistryAbi, usdgAbi } from "@/config/abis";
import { fmtUsd, shortAddr } from "@/lib/format";
import { checkAmount, ruleSentences, unitsToInput } from "@/lib/copy/rules";
import { weekendClosed } from "@/lib/copy/engine";
import { CountUp } from "@/components/traders/count-up";
import { HoldingsTable } from "@/components/app/holdings-table";
import { chainId, useVault, type VaultView } from "@/components/app/use-vaults";
import { LeaderTile, StatusLabel, pnlOf, vaultStatus } from "@/components/app/vault-status";
import { ActivityTable } from "@/components/activity/activity-table";
import { summaryOf, useActivity } from "@/components/activity/use-activity";
import { CopyPanel, type LeaderSummary } from "@/components/copy/copy-panel";
import { Sheet } from "@/components/copy/sheet";
import { FieldError, Note, TxProgress, explorer, linkBtn, primaryBtn, secondaryBtn } from "@/components/copy/ui";
import { useTx } from "@/components/copy/use-tx";
import { ago, inactive, useLeaderLastTrade, useWalletBatches } from "@/components/copy/use-wallet-info";
import { VaultChecklist } from "@/components/copy/vault-checklist";
import { CopyNotifications } from "./copy-notifications";
import { FundPrompt } from "@/components/fund/fund-sheet";
import { ShapeLoader } from "@/components/loader/shape-loader";
import { useShowLoader } from "@/components/loader/loading-area";
import { closeStep, depositSteps, planDeposit, setModeStep } from "@/components/copy/vault-actions";

const created = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** One vault: its numbers, holdings, rules, activity, and the owner's actions. */
export function VaultPage({ address }: { address: Address }) {
  const { address: me } = useAccount();
  const vault = useVault(address);
  const activity = useActivity([address]);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const v = vault.data;
  const summary = summaryOf(activity.data, address);

  // A closed vault no longer stores its leader onchain; the indexer remembers who it was created for.
  const leaderAddress = v && v.leader !== zeroAddress ? v.leader : (summary?.leader ?? zeroAddress);
  const registry = useReadContract({
    chainId,
    address: alonq.leaderRegistry,
    abi: leaderRegistryAbi,
    functionName: "leaders",
    args: [leaderAddress],
    query: { enabled: leaderAddress !== zeroAddress },
  });
  const leaderName = v?.leaderName || registry.data?.[0] || (leaderAddress !== zeroAddress ? shortAddr(leaderAddress) : "No trader");
  const lastTrade = useLeaderLastTrade(leaderAddress !== zeroAddress ? leaderAddress : undefined);

  // The page waits behind the loader: shown after 150ms, kept at least 400ms, so it never flickers.
  const waiting = vault.isLoading || v === undefined;
  const showLoader = useShowLoader(waiting);

  const refresh = async () => {
    await vault.refetch();
    await queryClient.invalidateQueries();
  };

  if (waiting || showLoader)
    return (
      <div aria-busy="true" className="mx-auto grid min-h-60 max-w-[1180px] place-items-center">
        {showLoader && <ShapeLoader label="Loading vault" />}
      </div>
    );
  if (v === null || !v.owner)
    return (
      <div className="mx-auto max-w-[1180px] rounded-[24px] bg-card px-6 py-14 text-center">
        <p className="m-0 text-[20px] font-semibold">No vault at this address</p>
        <Link href="/app" className="mt-5 inline-flex h-11 items-center rounded-2xl bg-forest px-5 text-[14.5px] font-semibold text-volt">
          Back to Overview
        </Link>
      </div>
    );

  const owner = !!me && v.owner.toLowerCase() === me.toLowerCase();
  // Until the first copy, the onboarding checklist stays up (the activity list replaces it after).
  const listening = vaultStatus(v) === "Copying" && !(activity.data?.rows ?? []).some((r) => r.kind === "copied");
  const status = vaultStatus(v);
  const { pnl, pct } = pnlOf(v);
  const leader: LeaderSummary = {
    address: leaderAddress,
    name: leaderName,
    handle: v.leaderHandle || registry.data?.[1] || undefined,
    copyFit: null,
    copiedPnlPct30d: null,
    riskNotes: 0,
    medianTradeUsd: null,
    topTicker: null,
    recentTrades: [],
  };

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-6">
      <nav data-anim="head" aria-label="Breadcrumb" className="-mb-2 flex items-center gap-2 text-[14px] text-muted">
        <Link href="/app/portfolio" className="underline-offset-4 hover:text-forest hover:underline">
          Portfolio
        </Link>
        <span aria-hidden="true">/</span> <span className="text-forest">Vault copying {leaderName}</span>
      </nav>

      <header data-anim="card" className="flex flex-wrap items-start gap-4 rounded-[24px] bg-card p-5 sm:p-7">
        <LeaderTile vault={{ leader: leaderAddress, leaderName }} className="size-14 text-[22px]" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="m-0 text-[28px] font-semibold tracking-[-0.015em]">
              {leaderAddress !== zeroAddress ? (
                <Link href={`/traders/${leaderAddress}`} className="underline-offset-4 hover:underline">
                  {leaderName}
                </Link>
              ) : (
                leaderName
              )}
            </h1>
            <StatusLabel vault={v} />
          </div>
          <p className="m-0 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-muted">
            <span>
              Vault <span className="font-mono">{shortAddr(v.address)}</span>
            </span>
            <a href={`${explorer}/address/${v.address}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-forest underline underline-offset-4">
              Explorer <ArrowUpRight size={14} strokeWidth={2} aria-hidden="true" />
            </a>
            <span>Created {summary ? created.format(new Date(summary.createdAt * 1000)) : "—"}</span>
            {!owner && <span>Owned by <span className="font-mono">{shortAddr(v.owner)}</span></span>}
          </p>
        </div>
      </header>

      <section aria-label="Vault numbers" className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <Num label="Value">
          <CountUp value={toUsd(v.value)} decimals={2} prefix="$" />
        </Num>
        <Num label="Deposited">
          <CountUp value={toUsd(v.netDeposits)} decimals={2} prefix="$" />
        </Num>
        <Num label="Profit" tone={pnl < 0n ? "text-persimmon-ink" : undefined}>
          <CountUp value={toUsd(pnl)} decimals={2} prefix="$" signed />
          {v.netDeposits > 0n && <span className="mt-1 block text-[14px] font-medium">{`${pct < 0 ? "−" : pct > 0 ? "+" : ""}${Math.abs(pct).toFixed(2)}%`}</span>}
        </Num>
        <Num label="Trades copied">{summary ? <CountUp value={summary.copied} /> : "—"}</Num>
        <Num label="Skipped">{summary ? <CountUp value={summary.skipped} /> : "—"}</Num>
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <Card title="Holdings">
          <HoldingsTable vault={v} />
        </Card>
        <Card
          title="Rules"
          aside={
            owner && status !== "Closed" ? (
              <button type="button" onClick={() => setEditing(true)} className={twMerge(secondaryBtn, "h-9 px-3 text-[13.5px]")}>
                <Pencil size={14} strokeWidth={2} /> Edit
              </button>
            ) : undefined
          }
        >
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[15px] leading-snug">
            {ruleSentences(v.rules).map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <p className="m-0 mt-4 border-t-2 border-hairline pt-4 text-[14.5px] font-semibold">Copying 24/7</p>
          {isWeekend() && (
            <p className="m-0 mt-1 text-[13.5px] text-muted">It&apos;s the weekend: prices are compared to Friday&apos;s close, with your weekend price check.</p>
          )}
          <p className="m-0 mt-2 text-[13.5px] text-muted">New rules apply from the next trade.</p>
        </Card>
      </div>

      {owner && status !== "Closed" && <Actions vault={v} leaderName={leaderName} onChanged={refresh} />}

      <Card title={listening ? "Listening" : "Activity"}>
        {listening && (
          <div className="mb-5 flex flex-col gap-3">
            <VaultChecklist vault={v.address} leader={leader} deposit={v.cash} rules={v.rules} />
            {lastTrade.lastTradeAt !== null && (
              <p className="m-0 text-[14.5px] text-body">
                Last trade by {leaderName}: {ago(lastTrade.lastTradeAt)}.
                {inactive(lastTrade.lastTradeAt) && " They haven't traded in over 30 days, so your vault may wait a while. You can withdraw any time."}
              </p>
            )}
            {owner && <CopyNotifications vault={v.address} rows={activity.data?.rows} leaderName={leaderName} minLeaderTradeUsd={v.rules.minLeaderTradeUsd} />}
          </div>
        )}
        {(!listening || (activity.data?.rows.length ?? 0) > 0) && (
          <ActivityTable
            rows={activity.data?.rows}
            names={{ [leaderAddress.toLowerCase()]: leaderName }}
            filters={{ [v.address.toLowerCase()]: v.rules.minLeaderTradeUsd }}
            loading={activity.isLoading}
            error={activity.error ? activity.error.message : null}
            empty={`Nothing yet. Your vault acts the next time ${leaderName} trades.`}
          />
        )}
        {!listening && owner && (
          <div className="mt-4">
            <CopyNotifications vault={v.address} rows={activity.data?.rows} leaderName={leaderName} minLeaderTradeUsd={v.rules.minLeaderTradeUsd} />
          </div>
        )}
      </Card>

      {owner && (
        <CopyPanel
          open={editing}
          onClose={() => setEditing(false)}
          leader={leader}
          mode={{ kind: "edit", vault: v.address, rules: v.rules, netDeposits: v.netDeposits, onSaved: refresh }}
        />
      )}
    </div>
  );
}

const toUsd = (units: bigint) => Number(units) / 1e6;

const withdrawnAbi = [{ type: "event", name: "Withdrawn", inputs: [{ name: "token", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }] }] as const;

/** Stocks the close sent to the wallet as shares (Withdrawn events for anything but USDG). */
function withdrawnTokens(receipts: TransactionReceipt[], v: VaultView): string[] {
  const out: string[] = [];
  for (const r of receipts) {
    for (const ev of parseEventLogs({ abi: withdrawnAbi, eventName: "Withdrawn", logs: r.logs })) {
      if (ev.address.toLowerCase() !== v.address.toLowerCase() || ev.args.token.toLowerCase() === alonq.usdg.toLowerCase()) continue;
      const p = v.positions.find((x) => x.token.toLowerCase() === ev.args.token.toLowerCase());
      out.push(p?.symbol ?? ev.args.token.slice(0, 8));
    }
  }
  return out;
}

/** The weekend as the contracts define it (Friday 20:00 to Sunday 20:00, New York). */
const isWeekend = () => weekendClosed(Math.floor(Date.now() / 1000));

function Num({ label, tone, children }: { label: string; tone?: string; children: ReactNode }) {
  return (
    <div data-anim="card" className="min-w-0 rounded-[20px] bg-card p-5">
      <p className="m-0 mb-2 text-[13.5px] text-muted">{label}</p>
      <div className={twMerge("tabular-nums text-[24px] font-semibold leading-tight tracking-[-0.01em]", tone)}>{children}</div>
    </div>
  );
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section data-anim="card" className="rounded-[24px] bg-card p-5 sm:p-7">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="m-0 text-[19px] font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------------------- actions

function Actions({ vault: v, leaderName, onChanged }: { vault: VaultView; leaderName: string; onChanged: () => Promise<void> }) {
  const config = useConfig();
  const mode = useTx();
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState(false);
  const paused = v.mode !== 0;

  return (
    <section data-anim="card" className="rounded-[24px] bg-card p-5 sm:p-7">
      <h2 className="m-0 mb-4 text-[19px] font-semibold">Manage</h2>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding} className={secondaryBtn}>
          <Plus size={17} strokeWidth={2} /> Add funds
        </button>
        {!v.stopped && (
          <button
            type="button"
            disabled={mode.busy}
            onClick={async () => {
              if (await mode.run([paused ? setModeStep(config, v.address, 0, "Resume copying") : setModeStep(config, v.address, 1, "Pause buys")])) await onChanged();
            }}
            className={secondaryBtn}
          >
            {paused ? <Play size={16} strokeWidth={2} /> : <Pause size={16} strokeWidth={2} />}
            {mode.busy ? "Confirm in your wallet…" : paused ? "Resume copying" : "Pause"}
          </button>
        )}
        <button type="button" onClick={() => setClosing(true)} className={twMerge(secondaryBtn, "border-persimmon text-persimmon-ink hover:bg-persimmon hover:text-cream")}>
          <LogOut size={16} strokeWidth={2} /> Stop and withdraw
        </button>
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {v.stopped ? (
          <Note tone="warn">The stop-loss fired: this vault sold its positions and stopped copying {leaderName}. You can withdraw what&apos;s left.</Note>
        ) : v.mode === 1 ? (
          <Note>Paused: no new buys. When {leaderName} sells, your vault still sells, and your stop-loss still applies.</Note>
        ) : v.mode === 2 ? (
          <Note>Paused: no buys or sells are copied. Your stop-loss still applies.</Note>
        ) : null}
        <TxProgress state={mode.state} steps={[mode.state.status !== "idle" && mode.state.status !== "done" ? mode.state.label : ""]} />
        {mode.state.status === "idle" && mode.state.notice && <Note>{mode.state.notice}</Note>}
      </div>

      {adding && <AddFunds vault={v} onDone={onChanged} />}
      <CloseDialog open={closing} vault={v} onClose={() => setClosing(false)} onDone={onChanged} />
    </section>
  );
}

function AddFunds({ vault: v, onDone }: { vault: VaultView; onDone: () => Promise<void> }) {
  const config = useConfig();
  const { address } = useAccount();
  const minTrade = v.rules.minTradeUsd;
  const balance = useReadContract({ chainId, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: address ? [address] : undefined, query: { enabled: !!address } });
  const [amount, setAmount] = useState("");
  const [touched, setTouched] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const tx = useTx();
  const batches = useWalletBatches();
  const check = checkAmount(amount, balance.data, minTrade);
  const showError = touched && check.error;

  async function submit() {
    setTouched(true);
    if (check.error || !check.units || !address) return;
    const plan = await planDeposit(config, address, v.address, check.units, batches);
    const steps = depositSteps(config, plan, v.address, check.units);
    setLabels(steps.map((s) => s.label));
    if (await tx.run(steps)) {
      setAmount("");
      setTouched(false);
      await balance.refetch();
      await onDone();
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="mt-5 flex flex-col gap-3 border-t-2 border-hairline pt-5"
    >
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor="add-amount" className="text-[14px] font-medium">
          Amount to add, in USDG
        </label>
        <span className="tabular-nums text-[13.5px] text-muted">Wallet: {balance.data === undefined ? "…" : fmtUsd(balance.data)}</span>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className={twMerge("flex h-12 min-w-[220px] flex-1 items-center gap-2 rounded-2xl border-2 bg-card px-4", showError ? "border-persimmon" : "border-forest")}>
          <span className="text-[18px] text-muted">$</span>
          <input
            id="add-amount"
            inputMode="decimal"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
            aria-invalid={showError ? true : undefined}
            aria-describedby={showError ? "add-amount-err" : undefined}
            className="tabular-nums min-w-0 flex-1 bg-transparent text-[18px] font-semibold outline-none"
          />
          <button type="button" disabled={!balance.data} onClick={() => setAmount(unitsToInput(balance.data ?? 0n))} className="h-8 rounded-xl border-2 border-forest px-2.5 text-[12.5px] font-semibold disabled:opacity-40">
            Max
          </button>
        </div>
        <button type="submit" disabled={tx.busy} className={primaryBtn}>
          {tx.busy ? "Confirm in your wallet…" : tx.state.status === "failed" ? "Retry" : "Add funds"}
        </button>
      </div>
      <FieldError id="add-amount-err">{showError ? check.error! : undefined}</FieldError>
      <FundPrompt
        show={balance.data !== undefined && check.units !== null && check.units > balance.data}
        message={`You have ${fmtUsd(balance.data ?? 0n)} USDG.`}
        needUsd={Number((check.units ?? 0n) - (balance.data ?? 0n)) / 1e6}
      />
      <TxProgress state={tx.state} steps={labels} />
      {tx.state.status === "idle" && tx.state.notice && <Note>{tx.state.notice}</Note>}
      {tx.state.status === "done" && <Note>Funds added. The vault uses them from the next trade.</Note>}
    </form>
  );
}

function CloseDialog({ open, vault: v, onClose, onDone }: { open: boolean; vault: VaultView; onClose: () => void; onDone: () => Promise<void> }) {
  const config = useConfig();
  const tx = useTx();
  const done = tx.state.status === "done";
  // What the one confirmation will do, before it's signed.
  const sells = v.positions.filter((p) => p.amount > 0n);
  const shares = (p: (typeof sells)[number]) => Number(formatUnits(p.shares, p.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 });
  // After it: positions the vault couldn't sell within the price check, sent to the wallet as shares instead.
  const keptAsShares = done && tx.state.status === "done" ? withdrawnTokens(tx.state.receipts, v) : [];
  // Refresh the page only once the result is dismissed: a closed vault no longer renders this section, so refreshing
  // straight away would take the result (and what was sent as shares) off screen before it's read.
  const dismiss = () => {
    onClose();
    if (done) void onDone();
  };
  return (
    <Sheet open={open} variant="center" labelledBy="close-title" onRequestClose={() => !tx.busy && dismiss()}>
      <div className="flex flex-col gap-4 p-6">
        <h2 id="close-title" className="m-0 text-[21px] font-semibold">
          {done ? "Vault closed" : "Stop and withdraw?"}
        </h2>
        {done ? (
          <div className="flex flex-col gap-2 text-[15px] leading-relaxed text-body">
            <p className="m-0">The vault is closed and the USDG is in your wallet.</p>
            {keptAsShares.length > 0 && (
              <p className="m-0">
                {keptAsShares.join(" and ")} couldn&apos;t be sold within your price check (the market was closed or the price was too far off), so
                {keptAsShares.length > 1 ? " they were" : " it was"} sent to your wallet as shares instead. Nothing was sold at a bad price.
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-[15px] leading-relaxed text-body">
            <p className="m-0 font-medium text-forest">
              {sells.length > 0
                ? `Sell ${sells.map((p) => `${shares(p)} ${p.symbol} (~${fmtUsd(p.value)})`).join(", ")} and send ~${fmtUsd(v.value)} USDG to your wallet.`
                : `Send ${fmtUsd(v.cash)} USDG to your wallet.`}
            </p>
            <ul className="m-0 flex flex-col gap-2 pl-5">
              {sells.length > 0 && (
                <li>
                  Each sale is checked against the stock&apos;s real price. If one fails the check, that stock is sent to your wallet as shares
                  instead, so you never sell at a bad price.
                </li>
              )}
              <li>Stops copying for good. This can&apos;t be undone; to copy again, you&apos;d create a new vault.</li>
            </ul>
          </div>
        )}
        <TxProgress state={tx.state} steps={["Stop and withdraw"]} />
        {tx.state.status === "idle" && tx.state.notice && <Note>{tx.state.notice}</Note>}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {done ? (
            <button type="button" autoFocus onClick={dismiss} className={primaryBtn}>
              Done
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={tx.busy}
                onClick={async () => {
                  await tx.run([closeStep(config, v.address)]);
                }}
                className={twMerge(primaryBtn, "bg-persimmon text-cream")}
              >
                {tx.busy ? "Confirm in your wallet…" : tx.state.status === "failed" ? "Retry" : "Confirm once in your wallet"}
              </button>
              <button type="button" autoFocus disabled={tx.busy} onClick={onClose} className={linkBtn}>
                Keep the vault
              </button>
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}
