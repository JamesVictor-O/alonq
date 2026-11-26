"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAccount, useDisconnect, useReadContract, useSwitchChain } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { ArrowLeftRight, Check, ChevronDown, Copy, ExternalLink, LogOut } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { appChains } from "@/config/chains";
import { fmtUsd, shortAddr } from "@/lib/format";
import { alonq } from "@/config/contracts";
import { usdgAbi } from "@/config/abis";

const target = appChains[0];
const explorer = target.blockExplorers?.default.url ?? "";
const swatches = ["bg-volt", "bg-lilac", "bg-butter", "bg-persimmon", "bg-mist"];

/**
 * The top bar's wallet control. Our own menu rather than RainbowKit's account modal, which RainbowKit
 * disables while the wallet is on an unsupported network: exactly when the user needs to switch or leave.
 */
/** `network`: show the network pill (the dashboard does; the public pages keep the header quieter). */
export function AccountMenu({ network = true }: { network?: boolean }) {
  const router = useRouter();
  const { address, chainId, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  const { openConnectModal } = useConnectModal();
  const { switchChain, isPending, error, reset } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const wrong = isConnected && chainId !== target.id;
  // The wallet's USDG on the app chain, next to the address (refreshed with every query invalidation).
  const usdg = useReadContract({ chainId: target.id, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: address ? [address] : undefined, query: { enabled: !!address } });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!isConnected || !address) {
    return (
      <button type="button" onClick={openConnectModal} className="h-11 rounded-full bg-forest px-5 text-[14px] font-semibold text-volt">
        Connect wallet
      </button>
    );
  }

  const item = "flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[14.5px] hover:bg-canvas disabled:opacity-50";

  return (
    <div ref={ref} className="relative flex items-center gap-3">
      {network && (
      <button
        type="button"
        onClick={() => (wrong ? switchChain({ chainId: target.id }) : setOpen((o) => !o))}
        title={wrong ? `Switch to ${target.name}` : undefined}
        className={twMerge(
          "hidden items-center rounded-full px-3 py-1.5 text-[13px] font-medium md:flex",
          wrong ? "bg-persimmon/15 text-persimmon-ink hover:bg-persimmon/25" : "bg-canvas",
        )}
      >
        {wrong ? (isPending ? "Check your wallet…" : "Wrong network · Switch") : target.name}
      </button>
      )}

      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          reset();
          setOpen((o) => !o);
        }}
        className="flex items-center gap-3 rounded-2xl py-1.5 pl-1.5 pr-2 hover:bg-canvas"
      >
        <span
          className={twMerge(
            "grid size-10 place-items-center rounded-full font-mono text-[12px] font-medium",
            swatches[parseInt(address.slice(2, 4), 16) % swatches.length],
          )}
        >
          {address.slice(2, 4).toUpperCase()}
        </span>
        <span className="num hidden text-[15px] sm:inline">{shortAddr(address)}</span>
        {!wrong && usdg.data !== undefined && (
          <span className="tabular-nums hidden text-[14px] text-muted md:inline" aria-label={`USDG balance ${fmtUsd(usdg.data)}`}>
            {fmtUsd(usdg.data)} USDG
          </span>
        )}
        <ChevronDown size={18} strokeWidth={1.6} className={twMerge("transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div role="menu" className="absolute right-0 top-[calc(100%+10px)] z-50 w-[300px] rounded-[20px] border border-hairline bg-card p-2">
          <div className="px-3 pb-3 pt-2">
            <p className="m-0 text-[12.5px] text-muted">Connected wallet</p>
            <p className="num m-0 mt-1 break-all text-[13.5px]">{address}</p>
            <p className={twMerge("m-0 mt-2 text-[13px]", wrong ? "text-persimmon-ink" : "text-muted")}>
              {wrong ? `On another network. ALONQ runs on ${target.name}.` : `On ${target.name}`}
            </p>
          </div>
          <div className="border-t border-hairline pt-2">
            {wrong && (
              <button type="button" role="menuitem" disabled={isPending} onClick={() => switchChain({ chainId: target.id })} className={item}>
                <ArrowLeftRight size={18} strokeWidth={1.6} /> {isPending ? "Check your wallet…" : `Switch to ${target.name}`}
              </button>
            )}
            {error && (
              <p className="m-0 px-3 pb-2 text-[13px] leading-snug text-persimmon-ink">
                Your wallet couldn&apos;t switch. Add {target.name} (chain ID {target.id}) to it
                {target.testnet ? ", or in Phantom turn on Testnet Mode" : ""}, then try again.
              </p>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(address);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  /* clipboard blocked: the address is shown above */
                }
              }}
              className={item}
            >
              {copied ? <Check size={18} strokeWidth={1.6} /> : <Copy size={18} strokeWidth={1.6} />}
              {copied ? "Copied" : "Copy address"}
            </button>
            <a role="menuitem" href={`${explorer}/address/${address}`} target="_blank" rel="noreferrer" className={item}>
              <ExternalLink size={18} strokeWidth={1.6} /> View on explorer
            </a>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                disconnect();
                router.push("/");
              }}
              className={twMerge(item, "text-persimmon-ink")}
            >
              <LogOut size={18} strokeWidth={1.6} /> Disconnect
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
