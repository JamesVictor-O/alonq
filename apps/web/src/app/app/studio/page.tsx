import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isDev } from "@/config/chains";
import { WalletGate } from "@/components/app/shell/app-shell";
import { LeaderStudio } from "@/components/app/studio/leader-studio";

export const metadata: Metadata = { title: "Leader studio" };

/** Testnet only: the leader's test trades on the mock venue. Mainnet leaders trade wherever they already trade. */
export default function StudioPage() {
  if (!isDev) notFound();
  return (
    <WalletGate>
      <LeaderStudio />
    </WalletGate>
  );
}
