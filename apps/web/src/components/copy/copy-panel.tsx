"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useAccount, useBalance, useConfig, useReadContract, useSwitchChain } from "wagmi";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { type Address, type Hex } from "viem";
import { X } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { gsap } from "@/lib/gsap";
import { appChains } from "@/config/chains";
import { alonq } from "@/config/contracts";
import { configAbi, usdgAbi } from "@/config/abis";
import { fmtEth, fmtUsd, shortAddr } from "@/lib/format";
import { signedPct } from "@/lib/traders/format";
import {
  DEFAULT_MIN_TRADE,
  FIXED_BEHAVIOUR,
  MAX_GUARD_PCT,
  parseUsd,
  PRESET_LABELS,
  checkAmount,
  fromRules,
  presetForm,
  presetOf,
  ruleErrors,
  ruleSentences,
  sameRules,
  toRules,
  tradeExample,
  unitsToInput,
  type Preset,
  type RuleErrors,
  type RuleForm,
  type Rules,
} from "@/lib/copy/rules";
import { chainId } from "@/components/app/use-vaults";
import { EligibilityStep, useEligibility } from "./eligibility";
import { Sheet } from "./sheet";
import { FieldError, InlineInput, Note, Progress, Segmented, TxProgress, linkBtn, primaryBtn } from "./ui";
import { useTx } from "./use-tx";
import { createSteps, createdVault, planCreate, setRulesStep } from "./vault-actions";
import { VaultChecklist } from "./vault-checklist";
import { FundPrompt, LOW_GAS } from "@/components/fund/fund-sheet";
import { estimateCopies, estimateSentence, suggestion, type PastTrade } from "@/lib/copy/estimate";
import { ago, inactive, useCopyLatency, useLeaderLastTrade, useWalletBatches } from "./use-wallet-info";

const target = appChains[0];

/** What the panel header and the live examples need to know about the trader. */
export type LeaderSummary = {
  address: Address;
  name: string;
  handle?: string;
  copyFit: number | null;
  copiedPnlPct30d: number | null;
  riskNotes: number;
  medianTradeUsd: number | null;
  topTicker: string | null;
  /** The leader's trades over the last 30 days, for the copy estimate. Empty when not known (e.g. edit mode). */
  recentTrades: PastTrade[];
};

export type PanelMode =
  | { kind: "create" }
  | { kind: "edit"; vault: Address; rules: Rules; netDeposits: bigint; onSaved: () => void };

type Screen = "amount" | "rules" | "review";

/**
 * Copy setup in one panel over the trader's profile: Amount, Rules, Review, then the wallet steps and an
 * onchain checklist. In edit mode (from the vault page) it opens at Rules and saves with setRules.
 */
export function CopyPanel({ open, onClose, leader, mode }: { open: boolean; onClose: () => void; leader: LeaderSummary; mode: PanelMode }) {
  /** Why closing needs a confirmation: unsaved values, or a wallet transaction still running. */
  const [discard, setDiscard] = useState<null | "values" | "busy">(null);
  const dirty = useRef(false);
  const busy = useRef(false);
  const [session, setSession] = useState(0);

  const requestClose = () => {
    if (busy.current) setDiscard("busy");
    else if (dirty.current) setDiscard("values");
    else close();
  };
  const close = () => {
    setDiscard(null);
    dirty.current = false;
    onClose();
    setSession((s) => s + 1); // a fresh form next time
  };

  return (
    <Sheet open={open} onRequestClose={requestClose} labelledBy="copy-panel-title">
      <div className="flex h-full max-h-dvh flex-col">
        <Header leader={leader} onClose={requestClose} edit={mode.kind === "edit"} />
        {discard && (
          <div role="alertdialog" aria-labelledby="discard-text" className="flex flex-wrap items-center gap-3 border-b-2 border-forest bg-butter/40 px-6 py-3">
            <p id="discard-text" className="m-0 flex-1 text-[14px] font-medium">
              {discard === "busy" ? "Your wallet transaction keeps going if you close this." : "Discard what you've entered?"}
            </p>
            <button type="button" autoFocus onClick={() => setDiscard(null)} className={linkBtn}>
              Keep editing
            </button>
            <button type="button" onClick={close} className="h-9 rounded-xl bg-forest px-4 text-[14px] font-semibold text-volt">
              {discard === "busy" ? "Close" : "Discard"}
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {open && (
            <Body
              key={session}
              leader={leader}
              mode={mode}
              onDirty={(d) => (dirty.current = d)}
              onBusy={(b) => (busy.current = b)}
              onClose={close}
            />
          )}
        </div>
      </div>
    </Sheet>
  );
}

function Header({ leader: l, onClose, edit }: { leader: LeaderSummary; onClose: () => void; edit: boolean }) {
  return (
    <header className="border-b-2 border-forest px-6 pb-5 pt-6">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[13px] font-medium text-muted">{edit ? "Edit rules for your vault copying" : "Copy"}</p>
          <h2 id="copy-panel-title" className="m-0 truncate text-[24px] font-semibold tracking-[-0.01em]">
            {l.name}
          </h2>
          <p className="m-0 mt-0.5 text-[13.5px] text-muted">
            {l.handle && `@${l.handle.replace(/^@/, "")} · `}
            <span className="font-mono">{shortAddr(l.address)}</span>
            {" · "}
            <Link href={`/traders/${l.address}`} onClick={onClose} className="font-semibold text-forest underline underline-offset-4">
              View profile
            </Link>
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-10 shrink-0 place-items-center rounded-xl border-2 border-hairline hover:border-forest">
          <X size={18} strokeWidth={2} />
        </button>
      </div>
      {(l.copyFit !== null || l.copiedPnlPct30d !== null) && (
        <dl className="m-0 mt-4 flex flex-wrap gap-x-6 gap-y-1 text-[13.5px]">
          {l.copyFit !== null && <Stat label="Copy fit" value={`${l.copyFit}`} />}
          {l.copiedPnlPct30d !== null && (
            <Stat label="30d copied PnL" value={signedPct(l.copiedPnlPct30d)} tone={l.copiedPnlPct30d < -0.0005 ? "text-persimmon-ink" : undefined} />
          )}
          <Stat label="Risk notes" value={String(l.riskNotes)} />
        </dl>
      )}
    </header>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-muted">{label}</dt>
      <dd className={twMerge("tabular-nums m-0 font-semibold", tone)}>{value}</dd>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- body

function Body({
  leader,
  mode,
  onDirty,
  onBusy,
  onClose,
}: {
  leader: LeaderSummary;
  mode: PanelMode;
  onDirty: (d: boolean) => void;
  onBusy: (b: boolean) => void;
  onClose: () => void;
}) {
  const { address, isConnected, chainId: walletChain } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { switchChain, isPending: switching } = useSwitchChain();
  const eligibility = useEligibility(address);
  // The amount must cover at least one copy: the default smallest copy (the Rules step can change it).
  const minTrade = parseUsd(DEFAULT_MIN_TRADE)!;
  const edit = mode.kind === "edit";

  const [screen, setScreen] = useState<Screen>(edit ? "rules" : "amount");
  const [amount, setAmount] = useState("");
  const [form, setForm] = useState<RuleForm>(() => (edit ? fromRules(mode.rules) : presetForm("balanced", 0n)));
  const [custom, setCustom] = useState(false);
  const tx = useTx();

  const balance = useReadContract({ chainId, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: address ? [address] : undefined, query: { enabled: !!address } });
  const deposit = edit ? mode.netDeposits : (checkAmount(amount, undefined, 0n).units ?? 0n);

  useEffect(() => {
    onBusy(tx.busy);
  }, [tx.busy, onBusy]);

  // The steps cross-fade.
  const fade = useRef<HTMLDivElement>(null);
  // Until the onchain eligibility check answers, show no step: an already-eligible wallet would otherwise flash the
  // form (and lose anything typed into it) before jumping to the amount.
  const checking = !edit && !eligibility.passed && eligibility.loading;
  const view = !isConnected ? "connect" : checking ? "checking" : !edit && !eligibility.passed ? "eligibility" : `${screen}-${tx.state.status === "done" ? "done" : ""}`;
  useEffect(() => {
    if (!fade.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(fade.current, { autoAlpha: 0, y: 8 }, { autoAlpha: 1, y: 0, duration: 0.3, ease: "power2.out" });
  }, [view]);

  const preset: Preset = custom ? "custom" : presetOf(form, deposit);
  const setRule = (patch: Partial<RuleForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    onDirty(true);
  };

  let content: ReactNode;
  if (!isConnected) {
    content = (
      <Section title="Connect a wallet" lead="Your vault belongs to the wallet you connect. Only that wallet can withdraw from it.">
        <button type="button" onClick={openConnectModal} className={primaryBtn}>
          Connect wallet
        </button>
      </Section>
    );
  } else if (checking) {
    content = null;
  } else if (!edit && !eligibility.passed) {
    content = (
      <Section title="Before you start">
        <EligibilityStep address={address!} onSigned={eligibility.save} />
      </Section>
    );
  } else if (screen === "amount") {
    content = (
      <AmountStep
        owner={address!}
        amount={amount}
        setAmount={(v) => {
          setAmount(v);
          onDirty(v !== "");
        }}
        balance={balance.data}
        refetchBalance={() => balance.refetch()}
        minTrade={minTrade}
        estimate={<CopyEstimate leader={leader} form={form} deposit={checkAmount(amount, undefined, 0n).units ?? 0n} />}
        onNext={(units) => {
          // A preset's stop-loss follows the deposit; custom values stay as typed.
          if (preset !== "custom") setForm((f) => presetForm(preset, units, f));
          setScreen("rules");
        }}
      />
    );
  } else if (screen === "rules") {
    content = (
      <RulesStep
        leader={leader}
        form={form}
        preset={preset}
        deposit={deposit}
        edit={edit}
        onPreset={(p) => {
          onDirty(true);
          if (p === "custom") return setCustom(true);
          setCustom(false);
          setForm((f) => presetForm(p, deposit, f));
        }}
        onChange={(patch) => {
          setCustom(false);
          setRule(patch);
        }}
        onBack={edit ? undefined : () => setScreen("amount")}
        onNext={edit ? undefined : () => setScreen("review")}
        save={
          edit ? (
            <SaveRules
              vault={mode.vault}
              current={mode.rules}
              next={form}
              errors={ruleErrors(form, deposit)}
              tx={tx}
              onSaved={() => {
                onDirty(false);
                mode.onSaved();
              }}
              onClose={onClose}
            />
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <ReviewStep
        leader={leader}
        owner={address!}
        form={form}
        deposit={deposit}
        eligibility={eligibility.proof}
        tx={tx}
        onEdit={setScreen}
        onCreated={() => onDirty(false)}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="px-6 pb-10 pt-6">
      {isConnected && walletChain !== target.id && (
        <div className="mb-5">
          <Note tone="warn">
            Your wallet is on another network. ALONQ runs on {target.name}.{" "}
            <button type="button" disabled={switching} onClick={() => switchChain({ chainId: target.id })} className={linkBtn}>
              {switching ? "Switching…" : `Switch to ${target.name}`}
            </button>
          </Note>
        </div>
      )}
      {!edit && isConnected && eligibility.passed && tx.state.status !== "done" && (
        <div className="mb-6">
          <Progress step={screen === "amount" ? 1 : screen === "rules" ? 2 : 3} total={3} />
        </div>
      )}
      {!edit && screen === "amount" && <InactiveLeader leader={leader} />}
      <div ref={fade}>{content}</div>
    </div>
  );
}

/**
 * "With $20, about 6 of Solid Ermine's 14 trades last month would have been copied", replayed with these rules
 * and this amount (lib/copy/estimate.ts), plus one suggestion when fewer than half would. Never blocks.
 */
function CopyEstimate({ leader, form, deposit }: { leader: LeaderSummary; form: RuleForm; deposit: bigint }) {
  const result = useMemo(() => {
    if (deposit === 0n || leader.recentTrades.length === 0 || Object.keys(ruleErrors(form, deposit)).length > 0) return null;
    const r = toRules(form);
    const rules = { ...r, followSells: r.followSells };
    const e = estimateCopies(leader.recentTrades, rules, deposit);
    return { sentence: estimateSentence(e, leader.name, deposit, rules), tip: suggestion(leader.recentTrades, rules, deposit) };
  }, [leader, form, deposit]);
  if (!result?.sentence) return null;
  return (
    <p aria-live="polite" className="m-0 text-[14px] leading-relaxed text-body">
      {result.sentence}
      {result.tip && <span className="mt-1 block font-medium text-forest">{result.tip}</span>}
    </p>
  );
}

/** A leader who hasn't traded in 30+ days: say so before money goes in. Never blocks. */
function InactiveLeader({ leader }: { leader: LeaderSummary }) {
  const { lastTradeAt } = useLeaderLastTrade(leader.address);
  if (!inactive(lastTradeAt)) return null;
  return (
    <div className="mb-5">
      <Note tone="warn">
        {leader.name} last traded {ago(lastTradeAt!)}. Your vault only acts when they trade, so it may sit idle. You can still go ahead, and
        withdraw any time.
      </Note>
    </div>
  );
}

function Section({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h3 className="m-0 text-[21px] font-semibold leading-snug">{title}</h3>
        {lead && <p className="m-0 mt-1.5 text-[15px] leading-relaxed text-body">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

// ----------------------------------------------------------------------------------------- amount

function AmountStep({
  owner,
  amount,
  setAmount,
  balance,
  refetchBalance,
  minTrade,
  estimate,
  onNext,
}: {
  owner: Address;
  amount: string;
  setAmount: (v: string) => void;
  balance: bigint | undefined;
  refetchBalance: () => Promise<unknown>;
  minTrade: bigint;
  estimate: ReactNode;
  onNext: (units: bigint) => void;
}) {
  const [touched, setTouched] = useState(false);
  const eth = useBalance({ address: owner, chainId });
  const check = checkAmount(amount, balance, minTrade);
  const showError = touched && check.error;
  // A balance below what's typed: add funds right here, without closing the panel.
  const short = balance !== undefined && check.units !== null && check.units > balance;
  useEffect(() => {
    // Funds that arrive while the panel is open show up without a reload.
    const id = setInterval(() => void refetchBalance(), 8000);
    return () => clearInterval(id);
  }, [refetchBalance]);

  return (
    <Section title="How much goes into this vault?">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (!check.error && check.units) onNext(check.units);
        }}
        className="flex flex-col gap-4"
      >
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <label htmlFor="vault-amount" className="text-[14px] font-medium">
              Vault total, in USDG
            </label>
            <span className="tabular-nums text-[13.5px] text-muted">
              Wallet: {balance === undefined ? "…" : fmtUsd(balance)}
            </span>
          </div>
          <div className={twMerge("flex h-16 items-center gap-2 rounded-2xl border-2 bg-card px-4", showError ? "border-persimmon" : "border-forest")}>
            <span className="text-[26px] text-muted">$</span>
            <input
              id="vault-amount"
              inputMode="decimal"
              autoFocus
              placeholder="100"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              onBlur={() => setTouched(amount !== "")}
              aria-invalid={showError ? true : undefined}
              aria-describedby={showError ? "vault-amount-err" : "vault-amount-help"}
              className="tabular-nums min-w-0 flex-1 bg-transparent text-[26px] font-semibold outline-none placeholder:text-line"
            />
            <button
              type="button"
              disabled={!balance}
              onClick={() => {
                setAmount(unitsToInput(balance ?? 0n));
                setTouched(true);
              }}
              className="h-9 rounded-xl border-2 border-forest px-3 text-[13px] font-semibold disabled:opacity-40"
            >
              Max
            </button>
          </div>
          <FieldError id="vault-amount-err">{showError ? check.error! : undefined}</FieldError>
          <p id="vault-amount-help" className="m-0 mt-2 text-[14px] leading-relaxed text-body">
            This money sits in a vault only you control. You can withdraw it anytime.
          </p>
        </div>

        <div className="grid grid-cols-2 overflow-hidden rounded-2xl border-2 border-forest text-[14px]">
          <div className="p-4">
            <p className="m-0 text-muted">Vault total</p>
            <p className="tabular-nums m-0 mt-1 text-[20px] font-semibold">{check.units ? fmtUsd(check.units) : "—"}</p>
            <p className="m-0 mt-1 leading-snug text-body">Everything the vault can use.</p>
          </div>
          <div className="border-l-2 border-forest bg-canvas p-4">
            <p className="m-0 text-muted">Per copied trade</p>
            <p className="m-0 mt-1 text-[20px] font-semibold">A slice</p>
            <p className="m-0 mt-1 leading-snug text-body">You cap each trade on the next step.</p>
          </div>
        </div>

        {estimate}

        <FundPrompt show={short} message={`You have ${fmtUsd(balance ?? 0n)} USDG.`} needUsd={Number((check.units ?? 0n) - (balance ?? 0n)) / 1e6} />
        <FundPrompt
          show={!short && !!eth.data && eth.data.value < LOW_GAS}
          message={`You'll need a little ${target.nativeCurrency.symbol} on ${target.name} for gas (${fmtEth(eth.data?.value ?? 0n)} now). Copies themselves cost you no gas.`}
        />

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button type="submit" className={primaryBtn}>
            Continue
          </button>
        </div>
      </form>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------ rules

function RulesStep({
  leader,
  form,
  preset,
  deposit,
  edit,
  onPreset,
  onChange,
  onBack,
  onNext,
  save,
}: {
  leader: LeaderSummary;
  form: RuleForm;
  preset: Preset;
  deposit: bigint;
  edit: boolean;
  onPreset: (p: Preset) => void;
  onChange: (patch: Partial<RuleForm>) => void;
  onBack?: () => void;
  onNext?: () => void;
  save?: ReactNode;
}) {
  const [tried, setTried] = useState(false);
  const errors = ruleErrors(form, deposit);
  const shown: RuleErrors = tried ? errors : Object.fromEntries(Object.entries(errors).filter(([k]) => form[k as keyof RuleForm] !== "")) as RuleErrors;
  const example = tradeExample(form, leader.name, leader.medianTradeUsd, leader.topTicker, deposit);

  return (
    <Section title={edit ? "Your rules" : "Set your rules"} lead={edit ? "New rules apply from the next trade." : "Pick a starting point, then change any number."}>
      <Segmented<Preset>
        label="Rule preset"
        value={preset}
        onChange={onPreset}
        options={(["careful", "balanced", "custom"] as const).map((p) => ({ value: p, label: PRESET_LABELS[p] }))}
      />

      <div className="flex flex-col gap-5 text-[17px] font-medium leading-[1.7]">
        <Rule title="Trade size" error={shown.copyPct ?? shown.maxPerTrade}>
          Copy <InlineInput label="Share of each trade, percent" value={form.copyPct} error={shown.copyPct} onChange={(v) => onChange({ copyPct: v })} />% of each trade, up to{" "}
          <span className="whitespace-nowrap">
            <InlineInput label="Most per trade, dollars" prefix="$" value={form.maxPerTrade} error={shown.maxPerTrade} onChange={(v) => onChange({ maxPerTrade: v })} /> per trade.
          </span>
          {example && <span className="mt-1 block text-[14px] font-normal leading-snug text-body">{example}</span>}
          <span className="mt-2 block font-normal">
            <CopyEstimate leader={leader} form={form} deposit={deposit} />
          </span>
        </Rule>
        <Rule title="Price check, weekdays" error={shown.weekdayGuardPct}>
          On weekdays, skip if the price is more than{" "}
          <InlineInput label="Weekday price check, percent" value={form.weekdayGuardPct} error={shown.weekdayGuardPct} onChange={(v) => onChange({ weekdayGuardPct: v })} />% from the
          stock&apos;s real price.
        </Rule>
        <Rule title="Price check, weekends and overnight" error={shown.offHoursGuardPct}>
          On weekends and overnight, compare to the last real price and skip beyond{" "}
          <InlineInput label="Weekend and overnight price check, percent" value={form.offHoursGuardPct} error={shown.offHoursGuardPct} onChange={(v) => onChange({ offHoursGuardPct: v })} />
          %.
          <span className="mt-1 block text-[14px] font-normal leading-snug text-body">Both are capped at {MAX_GUARD_PCT}%. The check happens inside the swap itself.</span>
        </Rule>
        <Rule title="Concentration" error={shown.stockPct}>
          At most <InlineInput label="Most in one stock, percent" value={form.stockPct} error={shown.stockPct} onChange={(v) => onChange({ stockPct: v })} />% of the vault in one stock.
        </Rule>
        <Rule title="Stop-loss" error={shown.stopUsd}>
          Sell everything and stop if the vault falls below{" "}
          <InlineInput label="Stop-loss floor, dollars" prefix="$" value={form.stopUsd} error={shown.stopUsd} onChange={(v) => onChange({ stopUsd: v })} />.
          <span className="mt-1 block text-[14px] font-normal leading-snug text-body">
            {form.stopUsd.trim() === "0" ? "Off. Enter an amount to turn it on." : "Checked on a regular schedule, not on every price move. 0 turns it off."}
          </span>
        </Rule>
        <Rule title="Smallest copy" error={shown.minTradeUsd}>
          Skip copies smaller than <InlineInput label="Smallest copy, dollars" prefix="$" value={form.minTradeUsd} error={shown.minTradeUsd} onChange={(v) => onChange({ minTradeUsd: v })} />.
        </Rule>
        <Rule title="Leader trade size" error={shown.minLeaderTradeUsd}>
          Only copy trades where the leader spends at least{" "}
          <InlineInput label="Smallest leader trade to copy, dollars" prefix="$" value={form.minLeaderTradeUsd} error={shown.minLeaderTradeUsd} onChange={(v) => onChange({ minLeaderTradeUsd: v })} />.
          <span className="mt-1 block text-[14px] font-normal leading-snug text-body">
            {form.minLeaderTradeUsd.trim() === "0" ? "Off: every trade counts. Useful for leaders who make lots of tiny trades." : "Smaller buys by the leader are skipped. Their sells are always followed."}
          </span>
        </Rule>
        <Rule title="Sells">
          <span>{FIXED_BEHAVIOUR[0]}</span>
          <span className="mt-1 block text-[14px] font-normal leading-snug text-muted">Always on, so your vault follows the leader out of a position.</span>
        </Rule>
      </div>

      {save ?? (
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => {
              setTried(true);
              if (Object.keys(errors).length === 0) onNext?.();
            }}
            className={primaryBtn}
          >
            Review
          </button>
          {onBack && (
            <button type="button" onClick={onBack} className={linkBtn}>
              Back
            </button>
          )}
        </div>
      )}
    </Section>
  );
}

function Rule({ title, error, children }: { title: string; error?: string; children: ReactNode }) {
  return (
    <div className="border-t-2 border-hairline pt-4 first:border-t-0 first:pt-0">
      <p className="m-0 mb-1 font-mono text-[11.5px] font-medium uppercase tracking-[0.09em] text-muted">{title}</p>
      <div>{children}</div>
      {error && (
        <span role="alert" className="mt-1.5 block text-[13.5px] font-normal leading-snug text-persimmon-ink">
          {error}
        </span>
      )}
    </div>
  );
}

function SaveRules({
  vault,
  current,
  next,
  errors,
  tx,
  onSaved,
  onClose,
}: {
  vault: Address;
  current: Rules;
  next: RuleForm;
  errors: RuleErrors;
  tx: ReturnType<typeof useTx>;
  onSaved: () => void;
  onClose: () => void;
}) {
  const config = useConfig();
  const invalid = Object.keys(errors).length > 0;
  const rules = invalid ? null : toRules(next);
  const unchanged = rules !== null && sameRules(rules, current);
  const s = tx.state;

  if (s.status === "done") {
    return (
      <div className="flex flex-col gap-4 pt-2">
        <Note>Rules saved. New rules apply from the next trade.</Note>
        <button type="button" onClick={onClose} className={primaryBtn}>
          Done
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 pt-2">
      <TxProgress state={s} steps={["Save rules"]} />
      {s.status === "idle" && s.notice && <Note>{s.notice}</Note>}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!rules || unchanged || tx.busy}
          onClick={async () => {
            if (!rules) return;
            if (await tx.run([setRulesStep(config, vault, rules)])) onSaved();
          }}
          className={primaryBtn}
        >
          {tx.busy ? "Saving…" : s.status === "failed" ? "Retry" : unchanged ? "No changes" : "Save rules"}
        </button>
        <button type="button" disabled={tx.busy} onClick={onClose} className={linkBtn}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------------------- review

function ReviewStep({
  leader,
  owner,
  form,
  deposit,
  eligibility,
  tx,
  onEdit,
  onCreated,
  onClose,
}: {
  leader: LeaderSummary;
  owner: Address;
  form: RuleForm;
  deposit: bigint;
  eligibility: Hex;
  tx: ReturnType<typeof useTx>;
  onEdit: (s: Screen) => void;
  onCreated: () => void;
  onClose: () => void;
}) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const rules = toRules(form);
  const [vault, setVault] = useState<Address | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const fee = useReadContract({ chainId, address: alonq.config, abi: configAbi, functionName: "fee" });
  const batches = useWalletBatches();
  const latency = useCopyLatency();
  const plan = useQuery({
    queryKey: ["create-plan", owner, deposit.toString(), batches],
    queryFn: () => planCreate(config, owner, deposit, batches),
    staleTime: 15_000,
  });
  const s = tx.state;

  async function start() {
    const fresh = await planCreate(config, owner, deposit, batches).catch(() => plan.data);
    if (!fresh) return;
    const steps = createSteps(config, fresh, owner, leader.address, rules, deposit, eligibility);
    setLabels(steps.map((x) => x.label));
    const receipts = await tx.run(steps);
    if (!receipts) return;
    setVault(createdVault(receipts));
    onCreated();
    queryClient.invalidateQueries(); // Overview, Portfolio and the profile's Manage button pick it up
  }

  if (s.status === "done" && vault) {
    return (
      <Section title="Your vault is live" lead={`It copies ${leader.name}'s next Stock Token trade.`}>
        <VaultChecklist vault={vault} leader={leader} deposit={deposit} rules={rules} />
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Link href={`/vaults/${vault}`} onClick={onClose} className={primaryBtn}>
            Go to vault
          </Link>
        </div>
      </Section>
    );
  }

  const running = s.status === "wallet" || s.status === "pending" || s.status === "failed";
  return (
    <Section title="Review">
      <dl className="m-0 flex flex-col divide-y-2 divide-hairline rounded-2xl border-2 border-forest">
        <Row label="Deposit" onEdit={running ? undefined : () => onEdit("amount")}>
          <span className="tabular-nums text-[18px] font-semibold">{fmtUsd(deposit)}</span>
        </Row>
        <Row label="Rules" onEdit={running ? undefined : () => onEdit("rules")}>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[15px] leading-snug">
            {ruleSentences(rules).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </Row>
        <Row label="Fee">
          <span className="text-[15px]">{fee.data ? feeSentence(fee.data[0], rules.maxPerTradeUsd) : "Checking the fee…"}</span>
        </Row>
      </dl>

      <div className="flex flex-col gap-2 text-[15px] leading-relaxed text-body">
        <p className="m-0">
          From now on, every Stock Token trade {leader.name} makes is checked against these rules and copied by your vault. Trades they
          made before today are not copied.
        </p>
        <p className="m-0">
          Copying runs 24/7: on weekdays against the stock&apos;s real price, on weekends and overnight against the last real price.
          {latency !== null && ` Copies usually land within ${latency} seconds.`}
        </p>
        <p className="m-0">You can pause or withdraw at any time. Only your wallet can withdraw.</p>
      </div>

      {running ? (
        <TxProgress state={s} steps={labels} />
      ) : (
        <>
          {s.status === "idle" && s.notice && <Note>{s.notice}</Note>}
          {plan.data && (
            <p className="m-0 text-[13.5px] text-muted">
              Creates your vault and deposits {fmtUsd(deposit)}.{" "}
              {plan.data.path.prompts === 1
                ? plan.data.path.kind === "batch" && plan.data.path.steps[0] !== "Create vault"
                  ? `The USDG approval (exactly ${fmtUsd(deposit)}) and the vault go in one confirmation.`
                  : "One confirmation."
                : plan.data.path.kind === "permit"
                  ? "First a USDG permit signature (no gas), then the vault transaction."
                  : `First a USDG approval for exactly ${fmtUsd(deposit)}, then the vault transaction.`}
            </p>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {s.status === "failed" ? (
          <>
            <button type="button" onClick={start} className={primaryBtn}>
              Retry
            </button>
            <button type="button" onClick={tx.reset} className={linkBtn}>
              Back to review
            </button>
          </>
        ) : (
          <button type="button" disabled={tx.busy || plan.isLoading} onClick={start} className={primaryBtn}>
            {tx.busy ? (s.status === "pending" ? "Confirming…" : "Confirm in your wallet…") : (plan.data?.path.button ?? "Preparing…")}
          </button>
        )}
      </div>
    </Section>
  );
}

/** The fee per copied trade in dollars and as a share of a full copy; skipped trades are free. */
function feeSentence(fee: bigint, maxPerTrade: bigint): string {
  if (fee === 0n) return "No fee per copied trade (0%). Skipped trades are free.";
  const pct = maxPerTrade > 0n ? (Number(fee) / Number(maxPerTrade)) * 100 : 0;
  return `Fee: ${fmtUsd(fee)} per copied trade (${pct.toFixed(pct < 1 ? 2 : 1)}% of a ${fmtUsd(maxPerTrade)} copy). Skipped trades are free.`;
}

function Row({ label, onEdit, children }: { label: string; onEdit?: () => void; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4 px-4 py-4">
      <dt className="w-16 shrink-0 pt-0.5 text-[13.5px] text-muted">{label}</dt>
      <dd className="m-0 min-w-0 flex-1">{children}</dd>
      {onEdit && (
        <button type="button" onClick={onEdit} className={twMerge(linkBtn, "text-[13px]")} aria-label={`Edit ${label.toLowerCase()}`}>
          Edit
        </button>
      )}
    </div>
  );
}
