import type { ReactNode } from "react";
import { AppShell } from "@/components/app/shell/app-shell";
import { TransitionReady } from "@/components/transition/transition-provider";

/**
 * Discover, trader profiles and stock boards live in the app frame (sidebar, top bar), like Overview. They
 * don't need a wallet, so pages here don't use WalletGate.
 */
export default function ExploreLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell>
      <TransitionReady />
      {children}
    </AppShell>
  );
}
