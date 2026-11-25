"use client";

import type { Config } from "wagmi";
import { getPublicClient, readContract, signTypedData, writeContract } from "wagmi/actions";
import { parseEventLogs, parseSignature, toFunctionSelector, type Address, type Hash, type Hex, type TransactionReceipt } from "viem";
import { alonq } from "@/config/contracts";
import { factoryAbi, usdgAbi, vaultAbi } from "@/config/abis";
import { chainId } from "@/components/app/use-vaults";
import type { Rules } from "@/lib/copy/rules";
import type { TxStep } from "./use-tx";

const PERMIT_SELECTOR = toFunctionSelector(
  "createVaultWithPermit(address,(uint16,uint16,uint16,uint16,bool,uint128,uint128,uint128),uint256,bytes,(uint256,uint8,bytes32,bytes32))",
).slice(2);

/** How USDG reaches the factory: a gasless permit signature, an approval first, or already approved. */
export type FundingPlan = { kind: "permit"; domain: { name: string; version: string } } | { kind: "approve" } | { kind: "ready" };

/** Fewest wallet steps for creating a vault: permit when the factory and USDG support it, else approve-if-needed. */
export async function planCreate(config: Config, owner: Address, deposit: bigint): Promise<FundingPlan> {
  const client = getPublicClient(config, { chainId });
  const code = await client?.getCode({ address: alonq.vaultFactory });
  if (code?.includes(PERMIT_SELECTOR)) {
    try {
      const d = await readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "eip712Domain" });
      return { kind: "permit", domain: { name: d[1], version: d[2] } };
    } catch {
      /* USDG without EIP-5267: approve instead */
    }
  }
  return (await allowance(config, owner, alonq.vaultFactory)) >= deposit ? { kind: "ready" } : { kind: "approve" };
}

/** Approve-if-needed for adding funds: the vault pulls USDG itself and has no permit entry point. */
export async function planDeposit(config: Config, owner: Address, vault: Address, amount: bigint): Promise<"approve" | "ready"> {
  return (await allowance(config, owner, vault)) >= amount ? "ready" : "approve";
}

const allowance = (config: Config, owner: Address, spender: Address) =>
  readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "allowance", args: [owner, spender] });

/** Exactly the amount, never unlimited. */
const approve = (config: Config, spender: Address, amount: bigint): TxStep => ({
  label: "Approve USDG",
  send: () => writeContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "approve", args: [spender, amount] }),
});

/** @param eligibility The signed attestation for EligibilityRegistry, or "0x" when already attested onchain. */
export function createSteps(
  config: Config,
  plan: FundingPlan,
  owner: Address,
  leader: Address,
  rules: Rules,
  deposit: bigint,
  eligibility: Hex,
): TxStep[] {
  if (plan.kind === "permit") {
    let signed: { deadline: bigint; v: number; r: Hash; s: Hash } | null = null;
    return [
      {
        label: "Sign USDG permit (no gas)",
        send: async () => {
          const nonce = await readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "nonces", args: [owner] });
          const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
          const sig = await signTypedData(config, {
            domain: { ...plan.domain, chainId, verifyingContract: alonq.usdg },
            types: {
              Permit: [
                { name: "owner", type: "address" },
                { name: "spender", type: "address" },
                { name: "value", type: "uint256" },
                { name: "nonce", type: "uint256" },
                { name: "deadline", type: "uint256" },
              ],
            },
            primaryType: "Permit",
            message: { owner, spender: alonq.vaultFactory, value: deposit, nonce, deadline },
          });
          const { r, s, v, yParity } = parseSignature(sig);
          signed = { deadline, v: Number(v ?? BigInt(yParity + 27)), r, s };
          return null;
        },
      },
      {
        label: "Create vault",
        send: () => {
          const p = signed!;
          return writeContract(config, {
            chainId,
            address: alonq.vaultFactory,
            abi: factoryAbi,
            functionName: "createVaultWithPermit",
            args: [leader, rules, deposit, eligibility, { deadline: p.deadline, v: p.v, r: p.r, s: p.s }],
          });
        },
      },
    ];
  }
  const create: TxStep = {
    label: "Create vault",
    send: () => writeContract(config, { chainId, address: alonq.vaultFactory, abi: factoryAbi, functionName: "createVault", args: [leader, rules, deposit, eligibility] }),
  };
  return plan.kind === "approve" ? [approve(config, alonq.vaultFactory, deposit), create] : [create];
}

export function depositSteps(config: Config, plan: "approve" | "ready", vault: Address, amount: bigint): TxStep[] {
  const deposit: TxStep = {
    label: "Add funds",
    send: () => writeContract(config, { chainId, address: vault, abi: vaultAbi, functionName: "deposit", args: [amount] }),
  };
  return plan === "approve" ? [approve(config, vault, amount), deposit] : [deposit];
}

export const setRulesStep = (config: Config, vault: Address, rules: Rules): TxStep => ({
  label: "Save rules",
  send: () => writeContract(config, { chainId, address: vault, abi: vaultAbi, functionName: "setRules", args: [rules] }),
});

/** Mode 0 = Active, 1 = SellsOnly (the app's "Pause"), 2 = Paused (copies nothing). */
export const setModeStep = (config: Config, vault: Address, mode: 0 | 1 | 2, label: string): TxStep => ({
  label,
  send: () => writeContract(config, { chainId, address: vault, abi: vaultAbi, functionName: "setMode", args: [mode] }),
});

export const closeStep = (config: Config, vault: Address): TxStep => ({
  label: "Stop and withdraw",
  send: () => writeContract(config, { chainId, address: vault, abi: vaultAbi, functionName: "closeAndWithdraw" }),
});

/** The new vault's address, from the factory's VaultCreated event. */
export function createdVault(receipts: TransactionReceipt[]): Address | null {
  for (const r of receipts) {
    const [ev] = parseEventLogs({ abi: factoryAbi, eventName: "VaultCreated", logs: r.logs });
    if (ev) return ev.args.vault;
  }
  return null;
}
