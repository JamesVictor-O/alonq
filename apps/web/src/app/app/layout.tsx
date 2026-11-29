import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app/shell/app-shell";
import { TransitionReady } from "@/components/transition/transition-provider";

export const metadata: Metadata = { title: "App" };

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell>
      <TransitionReady />
      {children}
    </AppShell>
  );
}
