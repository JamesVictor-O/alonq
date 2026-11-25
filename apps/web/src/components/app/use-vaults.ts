"use client";

import { useReadContract, useReadContracts } from "wagmi";
import type { Address } from "viem";
import { appChains } from "@/config/chains";
import { alonq } from "@/config/contracts";
import { erc20Abi, factoryAbi, leaderRegistryAbi, tokenRegistryAbi, usdgAbi, vaultAbi } from "@/config/abis";
import type { Rules } from "@/lib/copy/rules";
import { guardMode, type GuardMode } from "@/lib/copy/engine";

/** Reads always go to the app's chain, so the dashboard works while the wallet sits on another network. */
export const chainId = appChains[0].id;

/**
 * A Stock Token held by a vault. `amount` is the raw balance; `shares` is balanceOfUI (ERC-8056), what a split
 * changes. Value = raw amount × feed price (the feed already includes the multiplier). `mode` says whether
 * the feed is live (market open) or held (weekend / overnight: the last real price), as the vault decides.
 */
export type Position = {
  token: Address;
  symbol: string;
  amount: bigint;
  shares: bigint;
  decimals: number;
  price: bigint;
  value: bigint;
  mode: GuardMode | null;
};
export type VaultView = {
  address: Address;
  owner: Address;
  leader: Address;
  leaderName: string;
  leaderHandle: string;
  mode: 0 | 1 | 2; // Active, SellsOnly, Paused
  stopped: boolean;
  netDeposits: bigint;
  value: bigint;
  cash: bigint;
  rules: Rules;
  positions: Position[];
};

const FIELDS = ["leader", "mode", "stopped", "netDeposits", "vaultValue", "positions", "rules", "owner"] as const;

/** Every vault the owner has, with leader names and priced positions. Three batched rounds of reads. */
export function useVaults(owner: Address | undefined) {
  const list = useReadContract({
    chainId,
    address: alonq.vaultFactory,
    abi: factoryAbi,
    functionName: "vaultsOf",
    args: owner ? [owner] : undefined,
    query: { enabled: !!owner },
  });
  const views = useVaultViews(list.data, list.isSuccess);
  return {
    ...views,
    isLoading: views.isLoading || list.isLoading,
    refetch: async () => {
      await list.refetch();
      await views.refetch();
    },
  };
}

/** One vault by address (anyone's; the page checks ownership before offering actions). */
export function useVault(address: Address | undefined) {
  const views = useVaultViews(address ? [address] : undefined, !!address);
  return { ...views, data: views.data?.[0] ?? (views.data ? null : undefined) };
}

/** Reads a list of vaults: their fields, leader names and priced positions. */
function useVaultViews(list: readonly Address[] | undefined, listed: boolean) {
  const vaults = list ?? [];

  const base = useReadContracts({
    contracts: vaults.flatMap((v) => [
      ...FIELDS.map((f) => ({ chainId, address: v, abi: vaultAbi, functionName: f }) as const),
      { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "balanceOf", args: [v] } as const,
    ]),
    query: { enabled: vaults.length > 0 },
  });
  const per = FIELDS.length + 1;
  const row = (i: number) => base.data?.slice(i * per, (i + 1) * per).map((r) => r.result);

  // Leaders, then each position's balance, symbol and quote.
  const held = vaults.flatMap((v, i) => ((row(i)?.[5] as Address[] | undefined) ?? []).map((t) => [v, t] as const));
  const detail = useReadContracts({
    contracts: [
      ...vaults.map((_, i) => ({ chainId, address: alonq.leaderRegistry, abi: leaderRegistryAbi, functionName: "leaders", args: [row(i)?.[0] as Address] }) as const),
      ...held.flatMap(([v, t]) => [
        { chainId, address: t, abi: erc20Abi, functionName: "balanceOf", args: [v] } as const,
        { chainId, address: t, abi: erc20Abi, functionName: "symbol" } as const,
        { chainId, address: alonq.tokenRegistry, abi: tokenRegistryAbi, functionName: "quote", args: [t] } as const,
        { chainId, address: t, abi: erc20Abi, functionName: "balanceOfUI", args: [v] } as const,
      ]),
    ],
    query: { enabled: !!base.data },
  });

  const data: VaultView[] | undefined =
    base.data && detail.data
      ? vaults.map((address, i) => {
          const r = row(i)!;
          const leaderInfo = detail.data![i]?.result as readonly [string, string, number, boolean] | undefined;
          const positions = held
            .map(([v, token], j) => ({ v, token, j }))
            .filter((p) => p.v === address)
            .map(({ token, j }) => {
              const k = vaults.length + j * 4;
              const amount = (detail.data![k]?.result as bigint | undefined) ?? 0n;
              const q = detail.data![k + 2]?.result as { price: bigint; updatedAt: bigint; liveStaleness: number; decimals: number } | undefined;
              const decimals = q?.decimals ?? 18;
              const price = q?.price ?? 0n;
              const age = q && q.updatedAt > 0n ? Math.floor(Date.now() / 1000) - Number(q.updatedAt) : Number.POSITIVE_INFINITY;
              return {
                token,
                symbol: (detail.data![k + 1]?.result as string | undefined) ?? "?",
                amount,
                // Tokens without ERC-8056 show their raw amount.
                shares: (detail.data![k + 3]?.result as bigint | undefined) ?? amount,
                decimals,
                price,
                value: (amount * price) / 10n ** BigInt(decimals),
                mode: guardMode(age, q?.liveStaleness ?? undefined),
              };
            })
            .filter((p) => p.amount > 0n);
          return {
            address,
            leader: r[0] as Address,
            leaderName: leaderInfo?.[0] ?? "",
            leaderHandle: leaderInfo?.[1] ?? "",
            mode: Number(r[1] ?? 0) as 0 | 1 | 2,
            stopped: Boolean(r[2]),
            netDeposits: (r[3] as bigint | undefined) ?? 0n,
            value: (r[4] as bigint | undefined) ?? 0n,
            rules: r[6] as Rules,
            owner: r[7] as Address,
            cash: (r[8] as bigint | undefined) ?? 0n,
            positions,
          };
        })
      : vaults.length === 0 && listed
        ? []
        : undefined;

  const refetch = async () => {
    await base.refetch();
    await detail.refetch();
  };
  return { data, isLoading: !data && (base.isLoading || detail.isLoading), refetch };
}

/** Totals across vaults: value, net deposits, profit and its percentage. */
export function totals(vaults: VaultView[] | undefined) {
  const value = vaults?.reduce((a, v) => a + v.value, 0n) ?? 0n;
  const deposits = vaults?.reduce((a, v) => a + v.netDeposits, 0n) ?? 0n;
  const pnl = value - deposits;
  const pct = deposits > 0n ? Number((pnl * 1_000_000n) / deposits) / 10_000 : 0;
  return { value, deposits, pnl, pct };
}
