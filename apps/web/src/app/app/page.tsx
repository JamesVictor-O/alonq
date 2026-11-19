import { WalletGate } from "@/components/app/shell/app-shell";
import { Overview } from "@/components/app/overview/overview";

export default function AppPage() {
  return (
    <WalletGate>
      <Overview />
    </WalletGate>
  );
}
