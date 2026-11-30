import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { WalletGate } from "@/components/app/shell/app-shell";
import { VaultPage } from "@/components/vault/vault-page";
import { LoaderFallback } from "@/components/loader/shape-loader";

type Props = { params: Promise<{ address: string }> };

export const metadata: Metadata = { title: "Vault" };

export default function Page({ params }: Props) {
  return (
    <Suspense fallback={<LoaderFallback label="Loading vault" className="mx-auto max-w-[1180px]" />}>
      <Vault params={params} />
    </Suspense>
  );
}

async function Vault({ params }: Props) {
  const { address } = await params;
  if (!isAddress(address, { strict: false })) notFound();
  return (
    <WalletGate>
      <VaultPage address={getAddress(address)} />
    </WalletGate>
  );
}
