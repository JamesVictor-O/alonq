"use client";

import type { Config } from "wagmi";
import { getCapabilities, getPublicClient, readContract, sendCalls, signTypedData, waitForCallsStatus, writeContract } from "wagmi/actions";
import {
  domainSeparator,
  encodeFunctionData,
  parseEventLogs,
  parseSignature,
  toFunctionSelector,
  type Address,
  type Hash,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { alonq } from "@/config/contracts";
import { factoryAbi, usdgAbi, vaultAbi } from "@/config/abis";
import { chainId } from "@/components/app/use-vaults";
import type { Rules } from "@/lib/copy/rules";
import { signaturePath, type SignaturePath } from "@/lib/copy/signature-path";
import type { TxStep } from "./use-tx";

const PERMIT_SELECTOR = toFunctionSelector(
  "createVaultWithPermit(address,(uint16,uint16,uint16,uint16,bool,uint128,uint128,uint128),uint256,bytes,(uint256,uint8,bytes32,bytes32))",
).slice(2);

/** USDG's EIP-712 domain for permits, or null if it doesn't support EIP-2612. */
export type PermitDomain = { name: string; version: string };

/** A create or add-funds plan: the path (batch / permit / approve / ready) and, for a permit, USDG's domain. */
export type Plan = { path: SignaturePath; domain: PermitDomain | null };

/**
 * Whether the connected wallet takes EIP-5792 batched calls (wallet_sendCalls). A wallet that answers
 * wallet_getCapabilities does; one that throws doesn't.
 */
export async function walletBatches(config: Config, account: Address): Promise<boolean> {
  try {
    await getCapabilities(config, { account });
    return true;
  } catch {
    return false;
  }
}

/**
 * USDG's permit domain. EIP-5267's eip712Domain() when there is one; otherwise (Robinhood Chain's USDG has
 * permit and DOMAIN_SEPARATOR but no eip712Domain) name() with the version whose separator matches.
 */
export async function permitDomain(config: Config): Promise<PermitDomain | null> {
  try {
    const d = await readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "eip712Domain" });
    return { name: d[1], version: d[2] };
  } catch {
    /* no EIP-5267: try the separator */
  }
  try {
    const [name, separator] = await Promise.all([
      readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "name" }),
      readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "DOMAIN_SEPARATOR" }),
    ]);
    for (const version of ["1", "2"]) {
      if (domainSeparator({ domain: { name, version, chainId, verifyingContract: alonq.usdg } }) === separator) return { name, version };
    }
  } catch {
    /* no EIP-2612 */
  }
  return null;
}

/** Fewest wallet prompts for creating a vault (see lib/copy/signature-path.ts). */
export async function planCreate(config: Config, owner: Address, deposit: bigint, batches: boolean): Promise<Plan> {
  const client = getPublicClient(config, { chainId });
  const [code, covers] = await Promise.all([
    client?.getCode({ address: alonq.vaultFactory }),
    allowance(config, owner, alonq.vaultFactory).then((a) => a >= deposit),
  ]);
  const domain = !batches && !covers && code?.includes(PERMIT_SELECTOR) ? await permitDomain(config) : null;
  return { path: signaturePath({ sendCalls: batches, permit: domain !== null, allowanceCovers: covers }), domain };
}

/** Fewest prompts for adding funds: the vault pulls USDG itself and has no permit entry point. */
export async function planDeposit(config: Config, owner: Address, vault: Address, amount: bigint, batches: boolean): Promise<Plan> {
  const covers = (await allowance(config, owner, vault)) >= amount;
  return { path: signaturePath({ sendCalls: batches, permit: false, allowanceCovers: covers }, "Add funds"), domain: null };
}

/** One EIP-5792 batch: one popup, then wait for every call; returns the last transaction's hash. */
function batchStep(config: Config, label: string, calls: Call[]): TxStep {
  return {
    label,
    send: async () => {
      const { id } = await sendCalls(config, { chainId, calls });
      const res = await waitForCallsStatus(config, { id, timeout: 120_000 });
      if (res.status !== "success" || !res.receipts?.length) throw new Error("Transaction reverted");
      return res.receipts[res.receipts.length - 1].transactionHash;
    },
  };
}

type Call = { to: Address; data: Hex };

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
  plan: Plan,
  owner: Address,
  leader: Address,
  rules: Rules,
  deposit: bigint,
  eligibility: Hex,
): TxStep[] {
  const create = { to: alonq.vaultFactory, data: encodeFunctionData({ abi: factoryAbi, functionName: "createVault", args: [leader, rules, deposit, eligibility] }) };
  if (plan.path.kind === "batch") {
    const approve = { to: alonq.usdg, data: encodeFunctionData({ abi: usdgAbi, functionName: "approve", args: [alonq.vaultFactory, deposit] }) };
    return [batchStep(config, plan.path.steps[0], plan.path.steps[0] === "Create vault" ? [create] : [approve, create])];
  }
  if (plan.path.kind === "permit" && plan.domain) {
    const domain = plan.domain;
    let signed: { deadline: bigint; v: number; r: Hash; s: Hash } | null = null;
    return [
      {
        label: "Sign USDG permit (no gas)",
        send: async () => {
          const nonce = await readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "nonces", args: [owner] });
          const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
          const sig = await signTypedData(config, {
            domain: { ...domain, chainId, verifyingContract: alonq.usdg },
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
  const createTx: TxStep = {
    label: "Create vault",
    send: () => writeContract(config, { chainId, address: alonq.vaultFactory, abi: factoryAbi, functionName: "createVault", args: [leader, rules, deposit, eligibility] }),
  };
  return plan.path.kind === "approve" ? [approve(config, alonq.vaultFactory, deposit), createTx] : [createTx];
}

export function depositSteps(config: Config, plan: Plan, vault: Address, amount: bigint): TxStep[] {
  if (plan.path.kind === "batch") {
    const dep = { to: vault, data: encodeFunctionData({ abi: vaultAbi, functionName: "deposit", args: [amount] }) };
    const appr = { to: alonq.usdg, data: encodeFunctionData({ abi: usdgAbi, functionName: "approve", args: [vault, amount] }) };
    return [batchStep(config, plan.path.steps[0], plan.path.steps[0] === "Add funds" ? [dep] : [appr, dep])];
  }
  const deposit: TxStep = {
    label: "Add funds",
    send: () => writeContract(config, { chainId, address: vault, abi: vaultAbi, functionName: "deposit", args: [amount] }),
  };
  return plan.path.kind === "approve" ? [approve(config, vault, amount), deposit] : [deposit];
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
