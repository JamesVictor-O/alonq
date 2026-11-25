import type { Metadata } from "next";
import { WalletGate } from "@/components/app/shell/app-shell";
import { ActivityPage } from "@/components/activity/activity-page";

export const metadata: Metadata = { title: "Activity" };

export default function Page() {
  return (
    <WalletGate>
      <ActivityPage />
    </WalletGate>
  );
}
