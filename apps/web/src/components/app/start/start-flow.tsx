"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAccount, useBalance, useConfig, useReadContract, useReadContracts } from "wagmi";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { useQuery } from "@tanstack/react-query";
import { isAddress, parseUnits, type Address } from "viem";
import { twMerge } from "tailwind-merge";
import { appChains, isDev } from "@/config/chains";
import { alonq, featuredLeaders } from "@/config/contracts";
import { factoryAbi, leaderRegistryAbi, usdgAbi } from "@/config/abis";
import { ATTESTATION_KEY, restrictedCountries } from "@/config/eligibility";
import { fmtEth, fmtUsd, shortAddr } from "@/lib/format";
import { PillArrow, primaryPill } from "@/components/site/nav";
import { defaultRules, ruleErrors, toRules, CLOSED_BAND_BPS, type RuleForm } from "./rules-form";
import { useCreateVault } from "./use-create-vault";

const target = appChains[0];
const explorer = target.blockExplorers?.default.url ?? "";
const MIN_DEPOSIT = 20;
/** Enough native gas for a few vault actions (deposit, rule changes, withdraw). */
const LOW_GAS = parseUnits("0.0003", 18);

// Connecting and the network are handled by the app shell, before this flow is shown.
const STEPS = ["Eligibility", "Leader", "Deposit", "Rules", "Review"] as const;
type Step = (typeof STEPS)[number];

const noSubscribe = () => () => {};
/** False during SSR and hydration, true after: wallet state only exists in the browser. */
const useMounted = () => useSyncExternalStore(noSubscribe, () => true, () => false);

function readStored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // private mode or blocked storage: attest again each session
  }
}
const attestationKey = (a: Address) => `${ATTESTATION_KEY}:${a.toLowerCase()}`;

const secondary =
  "inline-flex h-11 items-center rounded-full border border-forest px-5 text-[14px] font-semibold text-forest transition-colors hover:bg-forest hover:text-cream disabled:pointer-events-none disabled:opacity-40";

// ---------------------------------------------------------------------------------------------- flow

export function StartFlow() {
  const { address } = useAccount();
  const mounted = useMounted();
  const queryClient = useQueryClient();
  const stored = useSyncExternalStore(noSubscribe, () => (address ? readStored(attestationKey(address)) : null), () => null);
  const [attestedNow, setAttestedNow] = useState<Address | null>(null);
  const attested = stored === "1" || (!!address && attestedNow === address);
  const [cursor, setCursor] = useState(1); // the first step the user moves through by hand
  const [leader, setLeader] = useState<Address | null>(null);
  const [amount, setAmount] = useState("100");
  const [rules, setRules] = useState<RuleForm>(defaultRules);
  const [created, setCreated] = useState(false); // locks the steps once the vault exists

  const deposit = useMemo(() => {
    try {
      return /^\d+(\.\d{0,6})?$/.test(amount.trim()) ? parseUnits(amount.trim(), 6) : 0n;
    } catch {
      return 0n;
    }
  }, [amount]);

  // Eligibility completes itself once attested (per wallet); the rest follow the cursor.
  const auto = !mounted || !attested ? 0 : null;
  const active = auto ?? cursor;
  const go = (i: number) => setCursor(Math.max(1, i));

  const summaries: Partial<Record<Step, ReactNode>> = {
    Eligibility: "Confirmed",
    Leader: leader && <LeaderName address={leader} />,
    Deposit: deposit > 0n && <span className="num">{fmtUsd(deposit)}</span>,
    Rules: `Copy ${rules.copyPct}% up to $${rules.maxPerTrade} · band ${rules.bandPct}%`,
  };

  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {STEPS.map((step, i) => (
        <StepCard
          key={step}
          index={i}
          title={step}
          state={i < active ? "done" : i === active ? (created ? "finished" : "active") : "todo"}
          summary={summaries[step]}
          onEdit={i >= 1 && i < active && !created ? () => go(i) : undefined}
        >
          {step === "Eligibility" && address && (
            <EligibilityStep
              onConfirm={() => {
                try {
                  localStorage.setItem(attestationKey(address), "1");
                } catch {
                  /* private mode: the attestation lasts this session */
                }
                setAttestedNow(address);
              }}
            />
          )}
          {step === "Leader" && (
            <LeaderStep
              selected={leader}
              onPick={(l) => {
                setLeader(l);
                go(2);
              }}
            />
          )}
          {step === "Deposit" && address && (
            <DepositStep owner={address} amount={amount} setAmount={setAmount} deposit={deposit} onNext={() => go(3)} />
          )}
          {step === "Rules" && <RulesStep rules={rules} setRules={setRules} deposit={deposit} onNext={() => go(4)} />}
          {step === "Review" && leader && address && (
            <ReviewStep owner={address} leader={leader} deposit={deposit} form={rules} onEdit={go} onCreated={() => {
                setCreated(true);
                queryClient.invalidateQueries(); // the dashboard and portfolio card pick up the new vault
              }}
            />
          )}
        </StepCard>
      ))}
    </ol>
  );
}

// ----------------------------------------------------------------------------------------- pieces

function StepCard({
  index,
  title,
  state,
  summary,
  onEdit,
  children,
}: {
  index: number;
  title: string;
  state: "done" | "active" | "finished" | "todo";
  summary?: ReactNode;
  onEdit?: () => void;
  children: ReactNode;
}) {
  return (
    <li
      aria-current={state === "active" || state === "finished" ? "step" : undefined}
      className={twMerge(
        "rounded-[24px] border bg-card transition-colors",
        state === "active" || state === "finished" ? "border-forest" : "border-transparent",
        state === "todo" && "bg-card/60",
      )}
    >
      <div className="flex min-h-16 items-center gap-4 px-5 sm:px-6">
        <span
          className={twMerge(
            "num grid size-8 shrink-0 place-items-center rounded-full text-[13px]",
            state === "done" || state === "finished"
              ? "bg-forest text-volt"
              : state === "active"
                ? "bg-volt text-forest"
                : "border border-line text-muted",
          )}
        >
          {state === "done" || state === "finished" ? "✓" : index + 1}
        </span>
        <h2 className={twMerge("m-0 text-[18px] font-semibold", state === "todo" && "text-muted")}>{title}</h2>
        {state === "done" && summary && <span className="ml-auto truncate text-[14px] text-body">{summary}</span>}
        {onEdit && (
          <button type="button" onClick={onEdit} className={twMerge("text-[13px] font-semibold underline underline-offset-4", !summary && "ml-auto")}>
            Edit
          </button>
        )}
      </div>
      {(state === "active" || state === "finished") && <div className="px-5 pb-6 sm:px-6 sm:pl-[72px]">{children}</div>}
    </li>
  );
}

function Note({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "warn" | "error" }) {
  return (
    <p
      className={twMerge(
        "m-0 rounded-2xl px-4 py-3 text-[14px] leading-relaxed",
        tone === "plain" && "bg-canvas text-body",
        tone === "warn" && "bg-butter/40 text-forest",
        tone === "error" && "bg-persimmon/15 text-persimmon-ink",
      )}
    >
      {children}
    </p>
  );
}

function Lead({ children }: { children: ReactNode }) {
  return <p className="m-0 mb-5 max-w-[56ch] text-[15px] leading-relaxed text-body">{children}</p>;
}

function LeaderName({ address }: { address: Address }) {
  const { data } = useReadContract({ chainId: target.id, address: alonq.leaderRegistry, abi: leaderRegistryAbi, functionName: "leaders", args: [address] });
  return <>{data?.[0] || shortAddr(address)}</>;
}

// ------------------------------------------------------------------------------------------ steps

function EligibilityStep({ onConfirm }: { onConfirm: () => void }) {
  const geo = useQuery({
    queryKey: ["geo"],
    queryFn: async () => (await fetch("/api/geo")).json() as Promise<{ country: string | null; restricted: boolean }>,
    staleTime: Infinity,
  });
  const [region, setRegion] = useState(false);
  const [risk, setRisk] = useState(false);

  if (geo.data?.restricted) {
    return (
      <Note tone="error">
        ALONQ isn&apos;t available in {restrictedCountries[geo.data.country!]}. Robinhood Stock Tokens can&apos;t be
        offered there, so we can&apos;t open a vault for you.
      </Note>
    );
  }
  return (
    <>
      <Lead>Two things before you follow anyone. You confirm them once for this wallet.</Lead>
      <div className="flex flex-col gap-3">
        <Check checked={region} onChange={setRegion}>
          I&apos;m not a US person, and I don&apos;t live in or act for anyone in a country or region where Stock Tokens
          are restricted ({Object.values(restrictedCountries).join(", ")}, Crimea, Donetsk or Luhansk).
        </Check>
        <Check checked={risk} onChange={setRisk}>
          I understand copying can lose money, a copy can be skipped or land at a different price than the
          trader&apos;s, and past returns don&apos;t predict future ones. Stock Tokens track a stock&apos;s price but
          aren&apos;t shares.
        </Check>
      </div>
      <button type="button" disabled={!region || !risk} onClick={onConfirm} className={twMerge(primaryPill, "mt-6 disabled:opacity-40")}>
        Confirm <PillArrow />
      </button>
    </>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer gap-3 text-[14.5px] leading-relaxed text-body">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-[3px] size-[18px] shrink-0 cursor-pointer accent-forest"
      />
      <span>{children}</span>
    </label>
  );
}

function LeaderStep({ selected, onPick }: { selected: Address | null; onPick: (a: Address) => void }) {
  // `?leader=0x…` puts that leader first (links from a leader's profile or an X post).
  const param = useSyncExternalStore(noSubscribe, () => new URLSearchParams(window.location.search).get("leader"), () => null);
  const extra = param && isAddress(param) ? param : null;
  const candidates = useMemo(() => {
    const all = extra ? [extra, ...featuredLeaders] : featuredLeaders;
    return all.filter((a, i) => all.findIndex((b) => b.toLowerCase() === a.toLowerCase()) === i);
  }, [extra]);
  const { data, isLoading } = useReadContracts({
    contracts: candidates.map((a) => ({ chainId: target.id, address: alonq.leaderRegistry, abi: leaderRegistryAbi, functionName: "leaders", args: [a] }) as const),
  });

  return (
    <>
      <Lead>
        Pick who to follow. When they trade a Stock Token, your vault makes the same trade at your size, checked against
        the stock&apos;s real price. They never touch your money.
      </Lead>
      {isLoading && <p className="m-0 text-[14px] text-muted">Reading the leader list…</p>}
      {!isLoading && candidates.length === 0 && <Note>No leaders are listed yet.</Note>}
      <div className="grid gap-3 sm:grid-cols-2">
        {candidates.map((a, i) => {
          const r = data?.[i]?.result;
          const listed = r?.[3] ?? false;
          return (
            <button
              key={a}
              type="button"
              disabled={!listed}
              onClick={() => onPick(a)}
              className={twMerge(
                "flex flex-col items-start gap-1 rounded-2xl border bg-card p-4 text-left transition-colors hover:border-forest disabled:pointer-events-none disabled:opacity-50",
                selected === a ? "border-forest" : "border-hairline",
              )}
            >
              <span className="text-[17px] font-semibold">{r?.[0] || shortAddr(a)}</span>
              <span className="text-[13.5px] text-muted">
                {r?.[1] ? `${r[1]} · ` : ""}
                <span className="num">{shortAddr(a)}</span>
              </span>
              <span className="mt-2 text-[13px] text-body">
                {!listed ? "Not listed" : r && r[2] > 0 ? `Fee ${r[2] / 100}% of profit` : "No fee"}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function DepositStep({
  owner,
  amount,
  setAmount,
  deposit,
  onNext,
}: {
  owner: Address;
  amount: string;
  setAmount: (s: string) => void;
  deposit: bigint;
  onNext: () => void;
}) {
  const usdg = useReadContract({ chainId: target.id, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: [owner] });
  const eth = useBalance({ address: owner, chainId: target.id });
  const config = useConfig();
  const [minting, setMinting] = useState<"idle" | "wallet" | "pending">("idle");
  async function mintTestUsdg() {
    try {
      setMinting("wallet");
      const hash = await writeContract(config, { chainId: target.id, address: alonq.usdg, abi: usdgAbi, functionName: "mint", args: [owner, 500_000_000n] });
      setMinting("pending");
      await waitForTransactionReceipt(config, { hash, chainId: target.id });
      await usdg.refetch();
    } finally {
      setMinting("idle");
    }
  }

  const bal = usdg.data ?? 0n;
  const tooSmall = deposit < parseUnits(String(MIN_DEPOSIT), 6);
  const tooBig = deposit > bal;
  const lowGas = eth.data && eth.data.value < LOW_GAS;

  return (
    <>
      <Lead>
        How much USDG goes into your vault. You can add more or withdraw everything whenever you like.
      </Lead>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <label className="flex flex-col gap-2">
          <span className="font-mono text-[12px] uppercase tracking-[0.09em] text-muted">Amount</span>
          <span className="flex h-14 items-center gap-1 rounded-2xl border border-forest bg-card px-4">
            <span className="text-[24px] text-muted">$</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              aria-label="Deposit in USDG"
              className="num w-[9ch] bg-transparent text-[24px] outline-none"
            />
          </span>
        </label>
        <dl className="m-0 grid grid-cols-[auto_auto] gap-x-4 gap-y-1 pb-2 text-[14px]">
          <dt className="text-muted">USDG in wallet</dt>
          <dd className="num m-0">{usdg.isLoading ? "…" : fmtUsd(bal)}</dd>
          <dt className="text-muted">{target.nativeCurrency.symbol} for gas</dt>
          <dd className="num m-0">{eth.data ? fmtEth(eth.data.value) : "…"}</dd>
        </dl>
      </div>

      <div className="mt-5 flex flex-col gap-3">
        {tooSmall && <Note>The minimum is ${MIN_DEPOSIT}, so each copy is big enough to be worth its fees.</Note>}
        {!tooSmall && tooBig && (
          <Note tone="warn">
            You have {fmtUsd(bal)} USDG.{" "}
            {isDev ? "Mint test USDG below, or lower the amount." : "Send USDG to this wallet on Robinhood Chain, or lower the amount."}
          </Note>
        )}
        {lowGas && (
          <Note tone="warn">
            You&apos;ll need a little {target.nativeCurrency.symbol} on {target.name} for gas (creating the vault, and
            later withdrawing). Copies themselves cost you no gas.{" "}
            {isDev ? (
              <a className="underline underline-offset-4" href="https://docs.base.org/base-chain/tools/network-faucets" target="_blank" rel="noreferrer">
                Get test ETH
              </a>
            ) : (
              <a className="underline underline-offset-4" href="https://docs.robinhood.com/chain/" target="_blank" rel="noreferrer">
                Bridge ETH to Robinhood Chain
              </a>
            )}
          </Note>
        )}
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" disabled={tooSmall || tooBig} onClick={onNext} className={twMerge(primaryPill, "disabled:opacity-40")}>
          Continue <PillArrow />
        </button>
        {isDev && (
          <button
            type="button"
            disabled={minting !== "idle"}
            onClick={() => mintTestUsdg().catch(() => {})}
            className={secondary}
          >
            {minting === "wallet" ? "Check your wallet…" : minting === "pending" ? "Minting…" : "Mint 500 test USDG"}
          </button>
        )}
      </div>
    </>
  );
}

function RulesStep({
  rules,
  setRules,
  deposit,
  onNext,
}: {
  rules: RuleForm;
  setRules: (r: RuleForm) => void;
  deposit: bigint;
  onNext: () => void;
}) {
  const errors = ruleErrors(rules);
  const field = (k: Exclude<keyof RuleForm, "closed">, label: string) => (
    <Inline label={label} value={rules[k]} invalid={!!errors[k]} onChange={(v) => setRules({ ...rules, [k]: v })} />
  );
  const stopOn = Number(rules.stopPct) > 0;
  const floor = !errors.stopPct && stopOn ? toRules({ ...rules, maxPerTrade: "1" }, deposit).stopFloor : 0n;
  const messages = Object.values(errors);

  return (
    <>
      <Lead>These are the defaults most followers start with. Tap a number to change it; you can change them later too.</Lead>
      <div className="flex flex-col gap-4 text-[19px] font-medium leading-[1.6] sm:text-[21px]">
        <p className="m-0">
          Copy {field("copyPct", "Share of each trade, percent")}% of each trade, up to{" "}
          <span className="whitespace-nowrap">${field("maxPerTrade", "Cap per trade, dollars")}.</span>
        </p>
        <p className="m-0">
          Skip a copy if the price is more than {field("bandPct", "Price band, percent")}% away from the stock&apos;s real
          price.
        </p>
        <p className="m-0">Never put more than {field("maxTokenPct", "Limit per stock, percent")}% of the vault in one stock.</p>
        <p className="m-0">
          If the vault falls {field("stopPct", "Stop-loss, percent")}% below what I put in
          {floor > 0n && <span className="text-muted"> ({fmtUsd(floor)})</span>}, sell everything and stop copying.
          {!stopOn && <span className="text-muted"> (Off.)</span>}
        </p>
        <p className="m-0">
          When the stock market is closed,{" "}
          <select
            value={rules.closed}
            onChange={(e) => setRules({ ...rules, closed: e.target.value as RuleForm["closed"] })}
            aria-label="When the market is closed"
            className="cursor-pointer border-b-2 border-forest bg-volt/40 font-medium outline-none [field-sizing:content] focus:bg-volt"
          >
            <option value="skip">skip copies</option>
            <option value="follow">copy with a tighter {CLOSED_BAND_BPS / 100}% band</option>
          </select>
          .
        </p>
      </div>
      {messages.length > 0 && (
        <div className="mt-5">
          <Note tone="error">{messages[0]}</Note>
        </div>
      )}
      <button type="button" disabled={messages.length > 0} onClick={onNext} className={twMerge(primaryPill, "mt-6 disabled:opacity-40")}>
        Review <PillArrow />
      </button>
    </>
  );
}

function Inline({ label, value, invalid, onChange }: { label: string; value: string; invalid: boolean; onChange: (v: string) => void }) {
  return (
    <input
      inputMode="decimal"
      aria-label={label}
      aria-invalid={invalid}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
      style={{ width: `${Math.max(1, value.length) + 0.6}ch` }}
      className={twMerge(
        "num mx-[0.15em] border-b-2 bg-volt/40 px-[0.1em] text-center text-[0.9em] outline-none focus:bg-volt",
        invalid ? "border-persimmon" : "border-forest",
      )}
    />
  );
}

function ReviewStep({
  owner,
  leader,
  deposit,
  form,
  onEdit,
  onCreated,
}: {
  owner: Address;
  leader: Address;
  deposit: bigint;
  form: RuleForm;
  onEdit: (i: number) => void;
  onCreated: () => void;
}) {
  const { create, phase, error, result } = useCreateVault(onCreated);
  const existing = useReadContract({ chainId: target.id, address: alonq.vaultFactory, abi: factoryAbi, functionName: "vaultsOf", args: [owner] });
  const rules = toRules(form, deposit);
  const busy = phase !== "idle" && phase !== "error" && phase !== "done";

  if (phase === "done" && result) {
    return (
      <div className="flex flex-col gap-4">
        <p className="m-0 text-[24px] font-semibold leading-tight">
          Your vault is live and following <LeaderName address={leader} />.
        </p>
        <Lead>
          The next time they trade a Stock Token, Reactive Network sees it and your vault copies it, usually within
          about a second. Each copy, or the reason it was skipped, lands in your copy log.
        </Lead>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[14px]">
          <dt className="text-muted">Vault</dt>
          <dd className="m-0">
            <a className="num break-all underline underline-offset-4" href={`${explorer}/address/${result.vault}`} target="_blank" rel="noreferrer">
              {result.vault}
            </a>
          </dd>
          <dt className="text-muted">Transaction</dt>
          <dd className="m-0">
            <a className="num underline underline-offset-4" href={`${explorer}/tx/${result.hash}`} target="_blank" rel="noreferrer">
              {shortAddr(result.hash)}
            </a>
          </dd>
        </dl>
        <Link href="/app" className={twMerge(primaryPill, "mt-2 self-start")}>
          Go to your dashboard <PillArrow />
        </Link>
      </div>
    );
  }

  const rows: [string, ReactNode, number][] = [
    ["Following", <LeaderName key="l" address={leader} />, 1],
    ["Deposit", <span key="d" className="num">{fmtUsd(deposit)}</span>, 2],
    ["Copy size", `${rules.copyBps / 100}% of each trade, up to ${fmtUsd(rules.maxPerTrade)}`, 3],
    ["Price band", `${rules.bandBps / 100}%`, 3],
    ["Per stock", `At most ${rules.maxTokenBps / 100}% of the vault`, 3],
    ["Stop-loss", rules.stopFloor > 0n ? `Below ${fmtUsd(rules.stopFloor)}` : "Off", 3],
    ["Market closed", rules.closedMode === 1 ? `Copy with a ${rules.closedBandBps / 100}% band` : "Skip", 3],
  ];

  const label: Record<string, string> = {
    checking: "Preparing…",
    approve: "Approve USDG in your wallet…",
    permit: "Sign the USDG permit in your wallet…",
    create: "Confirm the vault in your wallet…",
    confirming: "Creating your vault…",
  };

  return (
    <>
      <Lead>
        One transaction creates your vault, moves the deposit in and starts following. If your wallet asks to approve
        USDG first, the approval is for exactly {fmtUsd(deposit)}.
      </Lead>
      <dl className="m-0 divide-y divide-hairline rounded-2xl border border-hairline">
        {rows.map(([k, v, step]) => (
          <div key={k} className="flex items-baseline gap-4 px-4 py-3 text-[14.5px]">
            <dt className="w-24 shrink-0 text-muted sm:w-32">{k}</dt>
            <dd className="m-0 flex-1">{v}</dd>
            <button type="button" disabled={busy} onClick={() => onEdit(step)} className="text-[13px] font-semibold underline underline-offset-4 disabled:opacity-40">
              Edit
            </button>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex flex-col gap-3">
        {existing.data && existing.data.length > 0 && (
          <Note>
            This wallet already has {existing.data.length} vault{existing.data.length > 1 ? "s" : ""}. This creates a
            new one; the others keep running.
          </Note>
        )}
        {error && <Note tone="error">{error}</Note>}
      </div>
      <button type="button" disabled={busy} onClick={() => create(leader, rules, deposit)} className={twMerge(primaryPill, "mt-6 disabled:opacity-60")}>
        {busy ? label[phase] : phase === "error" ? "Try again" : "Create vault and follow"} {!busy && <PillArrow />}
      </button>
    </>
  );
}
