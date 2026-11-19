import type { Metadata } from "next";
import { StartFlow } from "@/components/app/start/start-flow";
import { WalletGate } from "@/components/app/shell/app-shell";

export const metadata: Metadata = { title: "Follow a trader" };

export default function FollowPage() {
  return (
    <WalletGate>
      <div className="mx-auto max-w-[760px]">
        <h1 className="m-0 text-[30px] font-semibold tracking-[-0.015em]">Follow a trader</h1>
        <p className="m-0 mb-7 mt-1 max-w-[56ch] text-[15px] text-muted">
          A vault of your own that copies one trader&apos;s Stock Token trades, by your rules. You can withdraw
          everything at any time.
        </p>
        <StartFlow />
      </div>
    </WalletGate>
  );
}
