"use client";

import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { X } from "lucide-react";
import { Mark } from "@/components/brand/logo";
import { appChains } from "@/config/chains";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { FundingBanner } from "./funding-banner";
import { CopyingStoppedBanner } from "@/components/app/infra-health";
import { PageMotion } from "@/components/transition/dashboard-motion";

const target = appChains[0];
const noSubscribe = () => () => {};

/**
 * The dashboard frame: sidebar and top bar. It always renders its children, so Next.js can render and
 * validate each page segment (instant navigation); the wallet gate lives in the pages, via WalletGate.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const main = useRef<HTMLElement>(null);

  return (
    <div className="min-h-screen bg-canvas font-sans text-forest">
      <aside className="fixed inset-y-0 left-0 hidden w-[280px] border-r border-hairline bg-card lg:block">
        <Sidebar />
      </aside>
      {menu && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="Close menu" onClick={() => setMenu(false)} className="absolute inset-0 bg-forest/40" />
          <aside className="absolute inset-y-0 left-0 w-[280px] bg-card">
            <button type="button" onClick={() => setMenu(false)} aria-label="Close menu" className="absolute right-4 top-6 grid size-9 place-items-center rounded-xl text-muted hover:bg-canvas">
              <X size={20} strokeWidth={1.75} />
            </button>
            <Sidebar onNavigate={() => setMenu(false)} />
          </aside>
        </div>
      )}
      <div className="lg:pl-[280px]">
        <Topbar onMenu={() => setMenu(true)} />
        <main ref={main} data-transition-main="" className="px-4 pb-16 pt-6 sm:px-8 lg:px-10">
          {children}
        </main>
        <PageMotion main={main} />
      </div>
    </div>
  );
}

/**
 * Wraps a page's wallet-dependent content: nothing until mounted (wallet state only exists in the browser),
 * the connect card when there's no wallet, and the wrong-network notice above the content when needed.
 */
export function WalletGate({ children }: { children: ReactNode }) {
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const { isConnected, chainId } = useAccount();
  if (!mounted) return null;
  if (!isConnected) return <ConnectGate />;
  return (
    <>
      {chainId !== target.id && <WrongNetwork />}
      <FundingBanner />
      <CopyingStoppedBanner />
      {children}
    </>
  );
}

function ConnectGate() {
  const { openConnectModal } = useConnectModal();
  return (
    <div className="mx-auto mt-10 flex max-w-[460px] flex-col items-center rounded-[24px] bg-card px-8 py-12 text-center">
      <Mark className="mb-6 h-14 w-auto" />
      <h1 className="m-0 mb-3 text-[26px] font-semibold tracking-[-0.01em]">Connect your wallet</h1>
      <p className="m-0 mb-8 text-[15px] leading-relaxed text-muted">
        Your vaults belong to your wallet. Connect it to see them, or to start following a trader.
      </p>
      <button type="button" onClick={openConnectModal} className="h-12 rounded-full bg-forest px-7 text-[15px] font-semibold text-volt">
        Connect wallet
      </button>
    </div>
  );
}

function WrongNetwork() {
  const { switchChain, isPending, error } = useSwitchChain();
  return (
    <div className="mb-6 flex flex-col gap-3 rounded-[20px] bg-butter/45 px-5 py-4 sm:flex-row sm:items-center">
      <div className="flex-1 text-[14.5px] leading-relaxed">
        <strong className="font-semibold">Your wallet is on another network.</strong> You can look around, but to create
        or change a vault, switch to {target.name}.
        {error && (
          <span className="mt-1 block text-persimmon-ink">
            Your wallet couldn&apos;t switch. Add {target.name} (chain ID {target.id}) to it and try again
            {target.testnet ? "; in Phantom, turn on Testnet Mode first" : ""}.
          </span>
        )}
      </div>
      <button
        type="button"
        disabled={isPending}
        onClick={() => switchChain({ chainId: target.id })}
        className="h-10 shrink-0 rounded-full bg-forest px-5 text-[14px] font-semibold text-volt disabled:opacity-60"
      >
        {isPending ? "Check your wallet…" : `Switch to ${target.name}`}
      </button>
    </div>
  );
}
