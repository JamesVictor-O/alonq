"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { ATTESTATION_KEY, restrictedCountries } from "@/config/eligibility";
import { Note, primaryBtn } from "./ui";

const keyFor = (a: Address) => `${ATTESTATION_KEY}:${a.toLowerCase()}`;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
};

function read(a: Address | undefined): boolean {
  if (!a) return false;
  try {
    return localStorage.getItem(keyFor(a)) === "1" || session.has(a.toLowerCase());
  } catch {
    return session.has(a.toLowerCase()); // storage blocked: the attestation lasts this session
  }
}
const session = new Set<string>();

/** Whether this wallet has confirmed eligibility (once per wallet), and a way to record it. */
export function useEligibility(address: Address | undefined) {
  const passed = useSyncExternalStore(subscribe, () => read(address), () => false);
  const confirm = () => {
    if (!address) return;
    session.add(address.toLowerCase());
    try {
      localStorage.setItem(keyFor(address), "1");
    } catch {
      /* private mode */
    }
    listeners.forEach((l) => l());
  };
  return { passed, confirm };
}

/** The region and risk confirmation. Shown only until this wallet has passed it. */
export function EligibilityStep({ onConfirm }: { onConfirm: () => void }) {
  const geo = useQuery({
    queryKey: ["geo"],
    queryFn: async () => (await fetch("/api/geo")).json() as Promise<{ country: string | null; restricted: boolean }>,
    staleTime: Infinity,
  });
  const [region, setRegion] = useState(false);
  const [risk, setRisk] = useState(false);

  if (geo.data?.restricted) {
    return (
      <Note tone="error">
        ALONQ isn&apos;t available in {restrictedCountries[geo.data.country!]}. Robinhood Stock Tokens can&apos;t be offered
        there, so we can&apos;t open a vault for you.
      </Note>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <p className="m-0 text-[15px] leading-relaxed text-body">Two things before your first vault. You confirm them once for this wallet.</p>
      <Check checked={region} onChange={setRegion}>
        I&apos;m not a US person, and I don&apos;t live in or act for anyone in a country or region where Stock Tokens are
        restricted ({Object.values(restrictedCountries).join(", ")}, Crimea, Donetsk or Luhansk).
      </Check>
      <Check checked={risk} onChange={setRisk}>
        I understand copying can lose money, a copy can be skipped or land at a different price than the trader&apos;s,
        and past returns don&apos;t predict future ones. Stock Tokens track a stock&apos;s price but aren&apos;t shares.
      </Check>
      <button type="button" disabled={!region || !risk} onClick={onConfirm} className={primaryBtn}>
        Confirm and continue
      </button>
    </div>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer gap-3 text-[14.5px] leading-relaxed text-body">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-[3px] size-[18px] shrink-0 cursor-pointer accent-forest" />
      <span>{children}</span>
    </label>
  );
}
