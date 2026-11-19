"use client";

import { useState } from "react";
import { useAccount, useConfig } from "wagmi";
import { getPublicClient, readContract, signTypedData, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { parseEventLogs, parseSignature, toFunctionSelector, type Address, type Hash } from "viem";
import { alonq } from "@/config/contracts";
import { factoryAbi, usdgAbi } from "@/config/abis";
import { appChains } from "@/config/chains";
import type { Rules } from "./rules-form";

const target = appChains[0].id;

export type Phase = "idle" | "checking" | "approve" | "permit" | "create" | "confirming" | "done" | "error";

const PERMIT_SELECTOR = toFunctionSelector(
  "createVaultWithPermit(address,(uint16,uint128,uint16,uint16,uint128,uint8,uint16),uint256,uint256,uint8,bytes32,bytes32)",
).slice(2);

/**
 * Creates the follower's vault: one signature plus one transaction when the factory and USDG support
 * EIP-2612 permit, otherwise an approval then the create transaction (skipped if the allowance is there).
 */
export function useCreateVault(onCreated?: () => void) {
  const config = useConfig();
  const { address } = useAccount();
  const chainId = target;
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ vault: Address; hash: Hash } | null>(null);

  async function create(leader: Address, rules: Rules, deposit: bigint) {
    if (!address || !chainId) return;
    setError(null);
    try {
      setPhase("checking");
      const client = getPublicClient(config, { chainId });
      const code = await client?.getCode({ address: alonq.vaultFactory });
      let domain: { name: string; version: string } | null = null;
      if (code?.includes(PERMIT_SELECTOR)) {
        try {
          const d = await readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "eip712Domain" });
          domain = { name: d[1], version: d[2] };
        } catch {
          domain = null; // USDG without EIP-5267: fall back to an approval
        }
      }

      let hash: Hash;
      if (domain) {
        setPhase("permit");
        const nonce = await readContract(config, { chainId, address: alonq.usdg, abi: usdgAbi, functionName: "nonces", args: [address] });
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
          message: { owner: address, spender: alonq.vaultFactory, value: deposit, nonce, deadline },
        });
        const { r, s, v, yParity } = parseSignature(sig);
        setPhase("create");
        hash = await writeContract(config, {
          chainId,
          address: alonq.vaultFactory,
          abi: factoryAbi,
          functionName: "createVaultWithPermit",
          args: [leader, rules, deposit, deadline, Number(v ?? BigInt(yParity + 27)), r, s],
        });
      } else {
        const allowance = await readContract(config, {
          chainId,
          address: alonq.usdg,
          abi: usdgAbi,
          functionName: "allowance",
          args: [address, alonq.vaultFactory],
        });
        if (allowance < deposit) {
          setPhase("approve");
          const approval = await writeContract(config, {
            chainId,
            address: alonq.usdg,
            abi: usdgAbi,
            functionName: "approve",
            args: [alonq.vaultFactory, deposit], // exactly the deposit, never unlimited
          });
          await waitForTransactionReceipt(config, { hash: approval, chainId });
        }
        setPhase("create");
        hash = await writeContract(config, {
          chainId,
          address: alonq.vaultFactory,
          abi: factoryAbi,
          functionName: "createVault",
          args: [leader, rules, deposit],
        });
      }

      setPhase("confirming");
      const receipt = await waitForTransactionReceipt(config, { hash, chainId });
      if (receipt.status !== "success") throw new Error("The transaction reverted.");
      const [created] = parseEventLogs({ abi: factoryAbi, eventName: "VaultCreated", logs: receipt.logs });
      setResult({ vault: created.args.vault, hash });
      setPhase("done");
      onCreated?.();
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  return { create, phase, error, result };
}

function explain(e: unknown): string {
  const err = e as { name?: string; shortMessage?: string; message?: string; cause?: { name?: string } };
  if (err.name === "UserRejectedRequestError" || err.cause?.name === "UserRejectedRequestError" || /rejected|denied/i.test(err.message ?? ""))
    return "You cancelled in your wallet. Nothing was sent.";
  return err.shortMessage ?? err.message ?? "Something went wrong.";
}
