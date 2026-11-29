"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { isPlainClick } from "@/components/transition/sides";
import { useTransitionRouter } from "@/components/transition/transition-provider";

/**
 * The landing page's way into the app. Not connected: opens the wallet modal (RainbowKit asks the wallet
 * for the app's chain as part of connecting, via initialChain), then goes to the dashboard once connected.
 * Already connected: goes straight there. Either way the site → app page transition plays; new-tab clicks
 * stay normal links. A wallet that reconnects silently on page load doesn't redirect; only a click does.
 */
export function LaunchButton({
  href = "/app",
  className,
  children,
  ...rest
}: { href?: string; className?: string; children: ReactNode } & Record<`data-${string}`, string>) {
  const router = useTransitionRouter();
  const { isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const wants = useRef(false);

  useEffect(() => {
    if (wants.current && isConnected) {
      wants.current = false;
      router.push(href);
    }
  }, [isConnected, href, router]);

  return (
    <a
      {...rest}
      href={href}
      className={className}
      onMouseEnter={() => router.prefetch(href)}
      onFocus={() => router.prefetch(href)}
      onClick={(e) => {
        if (!isPlainClick(e)) return; // new tab or window: the browser's own link
        e.preventDefault();
        if (isConnected || !openConnectModal) return router.push(href);
        wants.current = true;
        openConnectModal();
      }}
    >
      {children}
    </a>
  );
}
