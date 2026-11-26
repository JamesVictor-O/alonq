"use client";

import { useState } from "react";
import { appChains } from "@/config/chains";
import { fmtEth, fmtUsd } from "@/lib/format";
import { primaryBtn } from "@/components/copy/ui";
import { FundSheet, useFundingNeeds } from "./fund-sheet";

const target = appChains[0];

/** Overview, first time only: shown while the wallet has no USDG or no gas on the app chain. */
export function FirstFunds() {
  const needs = useFundingNeeds();
  const [open, setOpen] = useState(false);
  // Once funded the card goes, but an open sheet stays (same place in the tree, so its state survives) until the
  // user closes it and sees "Arrived".
  const show = needs.needsUsdg || needs.needsGas;
  const what = needs.needsUsdg && needs.needsGas ? "USDG to copy with, and a little ETH for gas" : needs.needsUsdg ? "USDG to copy with" : "a little ETH for gas";
  return (
    <>
      {show && (
        <section aria-labelledby="first-funds-title" className="mb-6 flex flex-col gap-4 rounded-[24px] bg-card p-6 sm:flex-row sm:items-center">
          <div className="flex-1">
            <h2 id="first-funds-title" className="m-0 text-[19px] font-semibold">
              Add funds to start
            </h2>
            <p className="m-0 mt-1 text-[15px] leading-relaxed text-body">
              Your wallet needs {what} on {target.name}. You have {fmtUsd(needs.usdg ?? 0n)} USDG and {fmtEth(needs.gas ?? 0n)} ETH there.
            </p>
          </div>
          <button type="button" onClick={() => setOpen(true)} className={primaryBtn}>
            Add funds
          </button>
        </section>
      )}
      <FundSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}
