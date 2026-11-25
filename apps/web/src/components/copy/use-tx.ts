"use client";

import { useCallback, useState } from "react";
import { useConfig } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import type { Hash, TransactionReceipt } from "viem";
import { chainId } from "@/components/app/use-vaults";
import { explainTxError, isRejection } from "@/lib/copy/tx-errors";

/**
 * One step of a flow: a transaction (returns its hash) or a signature (returns null, nothing to wait for).
 * Steps run in order; each waits for the one before it to be confirmed.
 */
export type TxStep = { label: string; send: () => Promise<Hash | null> };

export type TxState =
  | { status: "idle"; notice?: string }
  | { status: "wallet"; index: number; total: number; label: string }
  | { status: "pending"; index: number; total: number; label: string; hash: Hash }
  | { status: "failed"; index: number; total: number; label: string; error: string; hash?: Hash }
  | { status: "done"; receipts: TransactionReceipt[] };

/** Runs wallet steps with every state the UI shows: waiting, rejected, pending, failed and done. */
export function useTx() {
  const config = useConfig();
  const [state, setState] = useState<TxState>({ status: "idle" });

  const run = useCallback(
    async (steps: TxStep[]): Promise<TransactionReceipt[] | null> => {
      const receipts: TransactionReceipt[] = [];
      const total = steps.length;
      for (let index = 0; index < total; index++) {
        const { label, send } = steps[index];
        let hash: Hash | undefined;
        try {
          setState({ status: "wallet", index, total, label });
          const h = await send();
          if (h === null) continue; // a signature: nothing onchain to wait for
          hash = h;
          setState({ status: "pending", index, total, label, hash });
          const receipt = await waitForTransactionReceipt(config, { hash, chainId });
          if (receipt.status !== "success") throw new Error("Transaction reverted");
          receipts.push(receipt);
        } catch (e) {
          if (isRejection(e)) setState({ status: "idle", notice: "You cancelled in your wallet. Nothing was sent." });
          else setState({ status: "failed", index, total, label, error: explainTxError(e), hash });
          return null;
        }
      }
      setState({ status: "done", receipts });
      return receipts;
    },
    [config],
  );

  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, run, reset, busy: state.status === "wallet" || state.status === "pending" };
}
