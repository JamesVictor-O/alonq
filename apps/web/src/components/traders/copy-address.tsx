"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** An icon button that copies the address; "Copied" shows as a tooltip and is announced. */
export function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label="Copy address"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard blocked: the address is on screen */
          }
        }}
        className="grid size-8 place-items-center rounded-xl border-2 border-hairline bg-card text-forest hover:border-forest"
      >
        {copied ? <Check size={15} strokeWidth={2.2} aria-hidden="true" /> : <Copy size={15} strokeWidth={1.8} aria-hidden="true" />}
      </button>
      <span
        role="status"
        className={`pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-forest px-2 py-1 text-[12px] font-medium text-cream transition-opacity ${copied ? "opacity-100" : "opacity-0"}`}
      >
        {copied ? "Copied" : ""}
      </span>
    </span>
  );
}
