import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { WalletGate } from "@/components/app/shell/app-shell";
import { VaultPage } from "@/components/vault/vault-page";

type Props = { params: Promise<{ address: string }> };

export const metadata: Metadata = { title: "Vault" };

export default function Page({ params }: Props) {
  return (
    <Suspense fallback={<div className="mx-auto h-60 max-w-[1180px] animate-pulse rounded-[24px] bg-card" />}>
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
