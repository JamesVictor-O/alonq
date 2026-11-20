import type { Metadata } from "next";
import { WalletGate } from "@/components/app/shell/app-shell";
import { Portfolio } from "@/components/app/portfolio/portfolio";

export const metadata: Metadata = { title: "Portfolio" };

export default function PortfolioPage() {
  return (
    <WalletGate>
      <Portfolio />
    </WalletGate>
  );
}
