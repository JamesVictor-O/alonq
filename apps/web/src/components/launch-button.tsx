"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAccount } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";

/**
 * The landing page's way into the app. Not connected: opens the wallet modal (RainbowKit asks the wallet
 * for the app's chain as part of connecting, via initialChain), then goes to the dashboard once connected.
 * Already connected: goes straight there. A wallet that reconnects silently on page load doesn't redirect;
 * only a click does.
 */
export function LaunchButton({
  href = "/app",
  className,
  children,
  ...rest
}: { href?: string; className?: string; children: ReactNode } & Record<`data-${string}`, string>) {
  const router = useRouter();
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
      onClick={(e) => {
        if (isConnected || !openConnectModal) return; // a plain link
        e.preventDefault();
        wants.current = true;
        openConnectModal();
      }}
    >
      {children}
    </a>
  );
}
