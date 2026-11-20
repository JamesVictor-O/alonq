"use client";

import { useState, useSyncExternalStore } from "react";
import { useAccount, useSignMessage } from "wagmi";

const KEY = (a: string) => `alonq.claim:${a.toLowerCase()}`;
const noSubscribe = () => () => {};
function readClaim(address: string): string | null {
  try {
    return localStorage.getItem(KEY(address));
  } catch {
    return null;
  }
}

/** A SIWE-style message: who, what, where, when, and a nonce. */
function claimMessage(address: string, handle: string) {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  return [
    `${window.location.host} wants you to sign in with your Ethereum account:`,
    address,
    "",
    `Claim this wallet on ALONQ as @${handle}. This signature costs nothing and moves no funds.`,
    "",
    `URI: ${window.location.origin}`,
    "Version: 1",
    "Chain ID: 4663",
    `Nonce: ${nonce}`,
    `Issued At: ${new Date().toISOString()}`,
  ].join("\n");
}

/** "Claim this wallet": only for the connected owner of this address. */
export function ClaimWallet({ address, claimed }: { address: string; claimed: boolean }) {
  const { address: connected } = useAccount();
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const stored = useSyncExternalStore(noSubscribe, () => readClaim(address), () => null);
  const [handle, setHandle] = useState("");
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { signMessageAsync, isPending } = useSignMessage();

  if (!mounted || claimed || !connected || connected.toLowerCase() !== address.toLowerCase()) return null;
  const mine = done ?? stored;
  if (mine)
    return (
      <p className="m-0 text-[13px] font-medium text-plum">
        Claimed as @{mine} · pending review
      </p>
    );

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-12 items-center rounded-2xl border border-hairline bg-card px-6 text-[15px] font-semibold hover:border-forest">
        Claim this wallet
      </button>
    );

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        const h = handle.trim().replace(/^@/, "");
        if (!/^[A-Za-z0-9_]{1,15}$/.test(h)) return setError("An X handle is 1–15 letters, numbers or underscores.");
        try {
          const message = claimMessage(address, h);
          const signature = await signMessageAsync({ message });
          const res = await fetch("/api/claims", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address, handle: h, message, signature }) });
          const json = (await res.json()) as { error?: string };
          if (!res.ok) return setError(json.error ?? "The claim didn't go through.");
          try {
            localStorage.setItem(KEY(address), h);
          } catch {
            /* storage blocked: shown for this visit only */
          }
          setDone(h);
        } catch (err) {
          setError(/rejected|denied/i.test(String(err)) ? "You cancelled in your wallet." : "The signature didn't go through.");
        }
      }}
    >
      <label htmlFor="claim-handle" className="text-[13px] text-muted">
        Your X handle
      </label>
      <div className="flex gap-2">
        <input
          id="claim-handle"
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
          placeholder="@handle"
          className="h-12 w-48 rounded-2xl border border-hairline bg-card px-4 text-[15px] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-plum"
        />
        <button type="submit" disabled={isPending} className="h-12 rounded-2xl bg-forest px-5 text-[14.5px] font-semibold text-volt disabled:opacity-60">
          {isPending ? "Check your wallet…" : "Sign to claim"}
        </button>
      </div>
      <p className="m-0 max-w-[44ch] text-[13px] text-muted">A free signature proves you own this wallet. It moves no funds.</p>
      {error && (
        <p role="alert" className="m-0 text-[13.5px] text-persimmon-ink">
          {error}
        </p>
      )}
    </form>
  );
}
