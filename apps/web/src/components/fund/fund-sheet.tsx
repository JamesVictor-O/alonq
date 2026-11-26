"use client";

import { useMemo, useState } from "react";
import { useAccount, useBalance, useConfig, useReadContract } from "wagmi";
import { readContract, sendTransaction, switchChain, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { erc20Abi, parseUnits, type Address, type Hash } from "viem";
import { twMerge } from "tailwind-merge";
import { appChains, isDev } from "@/config/chains";
import { alonq } from "@/config/contracts";
import { usdgAbi } from "@/config/abis";
import { fmtEth, fmtUsd } from "@/lib/format";
import { formatQuote, quoteExpired, type BridgeStatus, type FundQuote, type SourceAsset } from "@/lib/fund/quote";
import { lifiExplorer, lifiProvider, testnetProvider } from "@/lib/fund/providers";
import { explainTxError, isRejection } from "@/lib/copy/tx-errors";
import { Sheet } from "@/components/copy/sheet";
import { Note, TxLink, linkBtn, primaryBtn, secondaryBtn } from "@/components/copy/ui";
import { chainId } from "@/components/app/use-vaults";

const target = appChains[0];
/** Enough native gas for a few vault actions (create, deposit, rule changes, withdraw). */
export const LOW_GAS = parseUnits("0.0003", 18);
/** What a gas top-up buys, in dollars, when the user has none on the app chain. */
const GAS_TOPUP_USD = 0.5;
const NATIVE: Address = "0x0000000000000000000000000000000000000000";

/** USDG and gas on the app chain: what decides whether the Fund step shows. */
export function useFundingNeeds() {
  const { address } = useAccount();
  const usdg = useReadContract({ chainId, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: address ? [address] : undefined, query: { enabled: !!address } });
  const gas = useBalance({ address, chainId, query: { enabled: !!address } });
  return {
    usdg: usdg.data,
    gas: gas.data?.value,
    needsUsdg: usdg.data !== undefined && usdg.data === 0n,
    needsGas: gas.data !== undefined && gas.data.value < LOW_GAS,
    refetch: async () => {
      await Promise.all([usdg.refetch(), gas.refetch()]);
    },
  };
}

/**
 * Add funds without leaving the app. Testnet: test ETH from a faucet, then mint test USDG. Mainnet: move USDC,
 * USDT or ETH from Ethereum, Base or Arbitrum into USDG on Robinhood Chain through LI.FI, with a little gas.
 * `needUsd`: the amount the user is trying to put in, when known.
 */
export function FundSheet({ open, onClose, needUsd }: { open: boolean; onClose: () => void; needUsd?: number }) {
  return (
    <Sheet open={open} onRequestClose={onClose} labelledBy="fund-title" variant="center">
      <div className="flex max-h-[85dvh] flex-col gap-4 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id="fund-title" className="m-0 text-[21px] font-semibold">
            Add funds
          </h2>
          <button type="button" onClick={onClose} className={linkBtn}>
            Close
          </button>
        </div>
        {open && (isDev ? <TestnetFunds onDone={onClose} /> : <LifiFunds needUsd={needUsd} onDone={onClose} />)}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------------------------------ testnet

function TestnetFunds({ onDone }: { onDone: () => void }) {
  const config = useConfig();
  const { address } = useAccount();
  const needs = useFundingNeeds();
  const queryClient = useQueryClient();
  const [state, setState] = useState<"idle" | "wallet" | "pending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<Hash | null>(null);

  async function mint() {
    if (!address) return;
    setError(null);
    try {
      setState("wallet");
      const h = await writeContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "mint", args: [address, testnetProvider.mintAmount] });
      setHash(h);
      setState("pending");
      await waitForTransactionReceipt(config, { hash: h, chainId });
      await needs.refetch();
      queryClient.invalidateQueries();
      setState("done");
    } catch (e) {
      setState("idle");
      setError(isRejection(e) ? "You cancelled in your wallet. Nothing was sent." : explainTxError(e));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[15px] leading-relaxed text-body">
        On {target.name} (testnet) there&apos;s nothing to bridge: you need a little test ETH for gas, then free test USDG.
      </p>
      <div className="rounded-2xl border-2 border-hairline p-4">
        <p className="m-0 text-[14px] font-semibold">1. Test ETH for gas</p>
        <p className="m-0 mt-1 text-[14px] text-body">
          {needs.gas === undefined ? "Checking…" : needs.needsGas ? `You have ${fmtEth(needs.gas)} ETH. Faucets need a person, so this one's a link.` : `You have ${fmtEth(needs.gas)} ETH. That's enough.`}
        </p>
        {needs.needsGas && (
          <div className="mt-3 flex flex-wrap gap-3">
            <a href={testnetProvider.faucetUrl} target="_blank" rel="noreferrer" className={secondaryBtn}>
              Get test ETH
            </a>
            <button type="button" onClick={() => needs.refetch()} className={linkBtn}>
              I&apos;ve got it, check again
            </button>
          </div>
        )}
      </div>
      <div className="rounded-2xl border-2 border-hairline p-4">
        <p className="m-0 text-[14px] font-semibold">2. Test USDG</p>
        <p className="m-0 mt-1 text-[14px] text-body">You have {needs.usdg === undefined ? "…" : fmtUsd(needs.usdg)} USDG. One transaction adds {fmtUsd(testnetProvider.mintAmount)}.</p>
        <button type="button" disabled={state === "wallet" || state === "pending" || needs.needsGas} onClick={mint} className={twMerge(primaryBtn, "mt-3")}>
          {state === "wallet" ? "Confirm in your wallet…" : state === "pending" ? "Minting…" : `Get ${fmtUsd(testnetProvider.mintAmount)} test USDG`}
        </button>
        {hash && state === "pending" && (
          <p className="m-0 mt-2 text-[13.5px]">
            <TxLink hash={hash} />
          </p>
        )}
      </div>
      {error && <Note tone="error">{error}</Note>}
      {state === "done" && (
        <>
          <Note>Arrived: {fmtUsd(testnetProvider.mintAmount)} test USDG is in your wallet.</Note>
          <button type="button" autoFocus onClick={onDone} className={primaryBtn}>
            Continue
          </button>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ mainnet

type Phase =
  | { at: "pick" }
  | { at: "wallet"; step: string }
  | { at: "bridging"; hash: Hash; label: string }
  | { at: "arrived" }
  | { at: "problem"; message: string };

function LifiFunds({ needUsd, onDone }: { needUsd?: number; onDone: () => void }) {
  const config = useConfig();
  const { address } = useAccount();
  const needs = useFundingNeeds();
  const queryClient = useQueryClient();
  const provider = useMemo(() => lifiProvider(target.id), []);
  const sources = useQuery({ queryKey: ["fund-sources", address], enabled: !!address, queryFn: () => provider.sources(address!), staleTime: 30_000 });
  const [chosen, setPicked] = useState<number>(0);
  // The largest balance is preselected (sources come sorted); a stale choice falls back to it.
  const picked = chosen < (sources.data?.length ?? 0) ? chosen : 0;
  const source: SourceAsset | undefined = sources.data?.[picked];
  const [usd, setUsd] = useState(String(Math.max(5, Math.ceil(needUsd ?? 20))));
  const amount = Math.min(Number(usd) || 0, source?.usd ?? 0);
  const [phase, setPhase] = useState<Phase>({ at: "pick" });
  const [notice, setNotice] = useState<string | null>(null);

  const quote = useQuery({
    queryKey: ["fund-quote", address, source?.chainId, source?.symbol, amount],
    enabled: !!address && !!source && amount >= 1 && phase.at === "pick",
    queryFn: () => provider.quote(address!, source!, amount, alonq.usdg),
    staleTime: 40_000,
    retry: false,
  });
  const gasQuote = useQuery({
    queryKey: ["fund-gas", address, source?.chainId, source?.symbol],
    enabled: !!address && !!source && needs.needsGas && phase.at === "pick",
    queryFn: () => provider.quote(address!, source!, GAS_TOPUP_USD, NATIVE),
    staleTime: 40_000,
    retry: false,
  });

  /** Switch to the source chain, approve exactly if needed, send, then follow the move until it lands. */
  async function move(q: FundQuote, label: string): Promise<boolean> {
    await switchChain(config, { chainId: q.from.chainId as never });
    if (q.approvalAddress && source && source.symbol !== "ETH") {
      const allowance = await readContract(config, { chainId: q.from.chainId as never, address: source.address, abi: erc20Abi, functionName: "allowance", args: [address!, q.approvalAddress] });
      if (allowance < q.from.amount) {
        setPhase({ at: "wallet", step: `Approve ${source.symbol} for exactly this move` });
        const h = await writeContract(config, { chainId: q.from.chainId as never, address: source.address, abi: erc20Abi, functionName: "approve", args: [q.approvalAddress, q.from.amount] });
        await waitForTransactionReceipt(config, { hash: h, chainId: q.from.chainId as never });
      }
    }
    setPhase({ at: "wallet", step: label });
    const hash = await sendTransaction(config, { chainId: q.from.chainId as never, to: q.tx.to, data: q.tx.data, value: q.tx.value });
    setPhase({ at: "bridging", hash, label });
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const s: BridgeStatus = await provider.status(hash, q.from.chainId, target.id).catch(() => ({ phase: "bridging" }) as BridgeStatus);
      if (s.phase === "arrived") return true;
      if (s.phase !== "bridging") {
        setPhase({ at: "problem", message: s.message });
        return false;
      }
    }
    setPhase({ at: "problem", message: "This is taking longer than usual. It may still arrive: follow it on the explorer link, then check your balance." });
    return false;
  }

  async function confirm() {
    let q = quote.data;
    if (!q) return;
    setNotice(null);
    try {
      if (quoteExpired(q)) {
        const fresh = await quote.refetch();
        if (!fresh.data) throw new Error("No route for this amount right now.");
        q = fresh.data;
        setNotice("Prices moved, so this is a fresh quote. Check it and confirm again.");
        return;
      }
      if (!(await move(q, `Move ${q.from.symbol} to ${target.name}`))) return;
      if (needs.needsGas && gasQuote.data) await move(gasQuote.data, `Add a little ETH for gas on ${target.name}`);
      await switchChain(config, { chainId: target.id });
      await needs.refetch();
      queryClient.invalidateQueries();
      setPhase({ at: "arrived" });
    } catch (e) {
      setPhase({ at: "pick" });
      setNotice(isRejection(e) ? "You cancelled in your wallet. Nothing was sent." : explainTxError(e));
    }
  }

  if (sources.isLoading) return <p className="m-0 text-[15px] text-muted">Looking for USDC, USDT and ETH on Ethereum, Base and Arbitrum…</p>;
  if (!sources.data?.length) {
    return (
      <Note>
        This wallet has no USDC, USDT or ETH on Ethereum, Base or Arbitrum. Send some to it there, or send USDG to it on {target.name}, then
        come back.
      </Note>
    );
  }
  if (phase.at === "arrived") {
    return (
      <>
        <Note>Arrived: your USDG is in your wallet on {target.name}.</Note>
        <button type="button" autoFocus onClick={onDone} className={primaryBtn}>
          Continue
        </button>
      </>
    );
  }

  const text = quote.data ? formatQuote(quote.data, target.name) : null;
  const busy = phase.at === "wallet" || phase.at === "bridging";
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0" disabled={busy}>
        <legend className="mb-2 text-[14px] font-medium">From</legend>
        {sources.data.map((s, i) => (
          <label key={`${s.chainId}-${s.symbol}`} className={twMerge("flex cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-3 text-[14.5px]", i === picked ? "border-forest" : "border-hairline")}>
            <input type="radio" name="fund-source" checked={i === picked} onChange={() => setPicked(i)} className="accent-forest" />
            <span className="flex-1 font-semibold">
              {s.symbol} on {s.chainName}
            </span>
            <span className="tabular-nums text-muted">${s.usd.toFixed(2)}</span>
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="fund-usd" className="mb-2 block text-[14px] font-medium">
          Amount, in dollars
        </label>
        <div className="flex h-12 items-center gap-2 rounded-2xl border-2 border-forest bg-card px-4">
          <span className="text-muted">$</span>
          <input id="fund-usd" inputMode="decimal" disabled={busy} value={usd} onChange={(e) => setUsd(e.target.value.replace(/[^\d.]/g, ""))} className="tabular-nums min-w-0 flex-1 bg-transparent text-[18px] font-semibold outline-none" />
        </div>
      </div>

      {quote.isFetching && !text && <p className="m-0 text-[14px] text-muted">Getting a quote…</p>}
      {quote.error && <Note tone="warn">{(quote.error as Error).message} Try a different amount or source.</Note>}
      {text && (
        <div className="rounded-2xl border-2 border-forest p-4 text-[14.5px] leading-relaxed">
          <p className="m-0 text-[16px] font-semibold">{text.headline}</p>
          <p className="m-0 mt-1 text-body">
            {text.time} {text.costs}
          </p>
          <p className="m-0 text-body">{text.minimum}</p>
          {needs.needsGas && gasQuote.data && (
            <p className="m-0 mt-1 text-body">Plus about ${GAS_TOPUP_USD.toFixed(2)} of ETH for gas on {target.name}, since you have none there (one more confirmation).</p>
          )}
        </div>
      )}

      {notice && <Note>{notice}</Note>}
      {phase.at === "wallet" && <Note>{phase.step}: confirm in your wallet.</Note>}
      {phase.at === "bridging" && (
        <Note>
          {phase.label}: on its way.{" "}
          <a href={lifiExplorer(phase.hash)} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">
            Follow the move
          </a>
        </Note>
      )}
      {phase.at === "problem" && <Note tone="error">{phase.message}</Note>}

      <button type="button" disabled={!quote.data || busy} onClick={confirm} className={primaryBtn}>
        {busy ? "In progress…" : phase.at === "problem" ? "Try again" : quote.data ? `Move ${fmtUsd(BigInt(Math.round(amount * 1e6)))} to ${target.name}` : "Waiting for a quote"}
      </button>
    </div>
  );
}

/** An inline "not enough" message with an Add funds button that opens the Fund sheet in place. */
/** `show` hides only the note: the sheet stays mounted so funds arriving mid-flow don't close it before "Arrived". */
export function FundPrompt({ message, needUsd, show = true }: { message: string; needUsd?: number; show?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {show && (
        <Note tone="warn">
          {message}{" "}
          <button type="button" onClick={() => setOpen(true)} className={linkBtn}>
            Add funds
          </button>
        </Note>
      )}
      <FundSheet open={open} onClose={() => setOpen(false)} needUsd={needUsd && needUsd > 0 ? needUsd : undefined} />
    </>
  );
}
