"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConfig, useReadContract } from "wagmi";
import { signTypedData, simulateContract } from "wagmi/actions";
import { decodeAbiParameters, encodeAbiParameters, stringToHex, type Address, type Hex } from "viem";
import { alonq } from "@/config/contracts";
import { attestationTuple, eligibilityAbi } from "@/config/abis";
import { COUNTRY_CODES, TERMS_URL, restrictedCountries } from "@/config/eligibility";
import { isRejection } from "@/lib/copy/tx-errors";
import { chainId } from "@/components/app/use-vaults";
import { FieldError, Note, primaryBtn } from "./ui";

/**
 * Eligibility is a signed attestation (EIP-712, no gas) that the factory checks onchain when the vault is
 * created: EligibilityRegistry stores it. ALONQ doesn't verify identity; the wallet's owner declares it.
 */

// A signed attestation not yet submitted (it goes in with createVault), kept per wallet and terms version so the
// user signs once. The contract refuses signatures older than 7 days, so a stored one is reused for 6.
const MAX_AGE_MS = 6 * 24 * 3600 * 1000;
// The signature is bound to the registry's EIP-712 domain (chain and contract), so the key names both: after a
// redeploy, a proof signed for the old registry would be rejected (BadSignature) and must be signed again.
const keyFor = (address: Address, terms: number) =>
  `alonq.eligibility.v2:${chainId}:${alonq.eligibility.toLowerCase()}:${address.toLowerCase()}:${terms}`;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

function readProof(address: Address | undefined, terms: number | undefined): Hex | null {
  if (!address || terms === undefined) return null;
  try {
    const raw = localStorage.getItem(keyFor(address, terms));
    if (!raw) return null;
    const { proof, at } = JSON.parse(raw) as { proof: Hex; at: number };
    return Date.now() - at < MAX_AGE_MS ? proof : null;
  } catch {
    return null; // storage blocked: sign again
  }
}

/** Whether this wallet may create a vault, and the signed attestation to send if it isn't onchain yet. */
export function useEligibility(address: Address | undefined) {
  const onchain = useReadContract({
    chainId,
    address: alonq.eligibility,
    abi: eligibilityAbi,
    functionName: "isEligible",
    args: address ? [address] : undefined,
    query: { enabled: !!address },
  });
  const terms = useReadContract({ chainId, address: alonq.eligibility, abi: eligibilityAbi, functionName: "termsVersion" });
  const [session, setSession] = useState<{ key: string; proof: Hex } | null>(null);
  const stored = useSyncExternalStore(subscribe, () => readProof(address, terms.data), () => null);
  const key = address && terms.data !== undefined ? keyFor(address, terms.data) : null;
  const candidate = stored ?? (session && session.key === key ? session.proof : null);
  // A stored signature is only trusted once the registry would accept it: simulate submit() with it. A signature for
  // an earlier deployment, other terms or past its age is dropped here, so the person signs again instead of
  // hitting a failed vault creation. A network error keeps it (the create step reports any real problem).
  const config = useConfig();
  const valid = useQuery({
    queryKey: ["eligibility-proof", chainId, alonq.eligibility, candidate],
    enabled: onchain.data === false && candidate !== null,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      try {
        const [a, sig] = decodeAbiParameters([attestationTuple, { type: "bytes" }], candidate!);
        await simulateContract(config, { chainId, address: alonq.eligibility, abi: eligibilityAbi, functionName: "submit", args: [a, sig], account: address });
        return true;
      } catch (e) {
        const rejected = /BadSignature|Expired|WrongTerms|NotEligible|decode|size/i.test(e instanceof Error ? `${e.name} ${e.message}` : String(e));
        if (rejected && key) {
          try {
            localStorage.removeItem(key);
          } catch {
            /* storage blocked */
          }
          setSession(null);
          listeners.forEach((l) => l());
        }
        return !rejected;
      }
    },
  });
  const proof = candidate !== null && valid.data !== false ? candidate : null;
  return {
    loading: onchain.isLoading || terms.isLoading || (onchain.data === false && candidate !== null && valid.isLoading),
    passed: onchain.data === true || (proof !== null && valid.data === true),
    /** The bytes createVault takes: empty when already attested onchain. */
    proof: onchain.data === true ? ("0x" as Hex) : (proof ?? ("0x" as Hex)),
    save: (p: Hex) => {
      if (!key) return;
      setSession({ key, proof: p });
      try {
        localStorage.setItem(key, JSON.stringify({ proof: p, at: Date.now() }));
      } catch {
        /* private mode: kept for this session */
      }
      listeners.forEach((l) => l());
    },
    refresh: () => onchain.refetch(),
  };
}

/** Country, "not a U.S. person", terms, then a signature. Shown only until this wallet has passed it. */
export function EligibilityStep({ address, onSigned }: { address: Address; onSigned: (proof: Hex) => void }) {
  const config = useConfig();
  const geo = useQuery({
    queryKey: ["geo"],
    queryFn: async () => (await fetch("/api/geo")).json() as Promise<{ country: string | null; restricted: boolean }>,
    staleTime: Infinity,
  });
  const terms = useReadContract({ chainId, address: alonq.eligibility, abi: eligibilityAbi, functionName: "termsVersion" });
  const [country, setCountry] = useState("");
  const [notUS, setNotUS] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const names = useMemo(() => {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    return COUNTRY_CODES.map((c) => ({ code: c, name: dn.of(c) ?? c })).sort((a, b) => a.name.localeCompare(b.name));
  }, []);
  const blocked = country !== "" && country in restrictedCountries;

  if (geo.data?.restricted) {
    return (
      <Note tone="error">
        ALONQ isn&apos;t available in {restrictedCountries[geo.data.country!]}. Robinhood Stock Tokens can&apos;t be offered there,
        so we can&apos;t open a vault for you.
      </Note>
    );
  }

  async function sign() {
    if (!country || blocked || !notUS || !agreed || terms.data === undefined) return;
    setError(null);
    setBusy(true);
    try {
      const message = {
        wallet: address,
        country: stringToHex(country, { size: 2 }),
        notUSPerson: true,
        termsVersion: terms.data,
        issuedAt: BigInt(Math.floor(Date.now() / 1000)),
      };
      const signature = await signTypedData(config, {
        domain: { name: "ALONQ Eligibility", version: "1", chainId, verifyingContract: alonq.eligibility },
        types: {
          Attestation: [
            { name: "wallet", type: "address" },
            { name: "country", type: "bytes2" },
            { name: "notUSPerson", type: "bool" },
            { name: "termsVersion", type: "uint32" },
            { name: "issuedAt", type: "uint64" },
          ],
        },
        primaryType: "Attestation",
        message,
      });
      onSigned(encodeAbiParameters([attestationTuple, { type: "bytes" }], [message, signature]));
    } catch (e) {
      setError(isRejection(e) ? "You cancelled in your wallet. Nothing was signed." : "Your wallet couldn't sign that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="m-0 text-[15px] leading-relaxed text-body">
        ALONQ doesn&apos;t verify identity. You confirm eligibility yourself, once per wallet, by signing it (no gas). The
        signature is checked onchain when your vault is created.
      </p>
      <div>
        <label htmlFor="elig-country" className="mb-2 block text-[14px] font-medium">
          Country you live in
        </label>
        <select
          id="elig-country"
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          aria-invalid={blocked || undefined}
          aria-describedby={blocked ? "elig-country-err" : undefined}
          className="h-12 w-full rounded-2xl border-2 border-forest bg-card px-3 text-[15px]"
        >
          <option value="">Choose a country</option>
          {names.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
        <FieldError id="elig-country-err">
          {blocked ? `ALONQ isn't available in ${restrictedCountries[country]}: Robinhood Stock Tokens can't be offered there.` : undefined}
        </FieldError>
      </div>
      <Check checked={notUS} onChange={setNotUS}>
        I&apos;m not a U.S. person, and I don&apos;t act for anyone in a restricted country or region (including Crimea, Donetsk and
        Luhansk).
      </Check>
      <Check checked={agreed} onChange={setAgreed}>
        I&apos;ve read the{" "}
        <a href={TERMS_URL} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">
          terms
        </a>{" "}
        and understand copying can lose money, a copy can be skipped or fill at a different price than the leader&apos;s, and
        Stock Tokens track a stock&apos;s price but aren&apos;t shares.
      </Check>
      {error && <Note tone="error">{error}</Note>}
      <button type="button" disabled={!country || blocked || !notUS || !agreed || busy || terms.data === undefined} onClick={sign} className={primaryBtn}>
        {busy ? "Sign in your wallet…" : "Sign and continue"}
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
