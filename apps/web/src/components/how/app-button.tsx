"use client";

import { useSyncExternalStore } from "react";
import { useAccount } from "wagmi";
import { twMerge } from "tailwind-merge";
import { LaunchButton } from "@/components/launch-button";
import { PillArrow, primaryPill } from "@/components/site/nav";

const noSubscribe = () => () => {};

/** "Dashboard" with a wallet connected (a plain link), "Launch app" without (connects first, then goes there). */
export function AppButton({ className, ...rest }: { className?: string } & Record<`data-${string}`, string>) {
  const { isConnected } = useAccount();
  // Wallet state exists only in the browser: render the signed-out label until mounted so hydration matches.
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  return (
    <LaunchButton {...rest} href="/app" className={twMerge(primaryPill, className)}>
      {mounted && isConnected ? "Dashboard" : "Launch app"} <PillArrow />
    </LaunchButton>
  );
}
