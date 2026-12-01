import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isDev } from "@/config/chains";
import { LeaderStudio } from "@/components/app/studio/leader-studio";

export const metadata: Metadata = { title: "Leader studio" };

/**
 * Testnet only: trade as the testnet leader (the server signs). No wallet gate: anyone trying ALONQ can make the
 * leader trade and watch their own vault copy it. Mainnet leaders trade wherever they already trade.
 */
export default function StudioPage() {
  if (!isDev) notFound();
  return <LeaderStudio />;
}
