"use client";

import { useImperativeHandle, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { gsap, useGSAP } from "@/lib/gsap";
import { isSkipped, trades, type Trade } from "./trades";

export type TapesHandle = { pushLeader: (t: Trade) => void; pushVault: (t: Trade) => void };
type LaneHandle = { push: (t: Trade) => void };
type Kind = "leader" | "vault";
type Entry = { id: number; trade: Trade };

const MAX_ENTRIES = 8;
const GAP = 44;
const REDUCE = "(prefers-reduced-motion: reduce)";

// Reduced motion is read through an external store so the server render (no preference)
// and the client render agree during hydration.
const subscribeReduce = (cb: () => void) => {
  const mq = window.matchMedia(REDUCE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReduce, () => window.matchMedia(REDUCE).matches, () => false);

/** With reduced motion the tapes open pre-filled with the first four trades, newest first. */
const prefill: Entry[] = trades
  .slice(0, 4)
  .map((trade, i) => ({ id: -1 - i, trade }))
  .reverse();

const pad = "px-[clamp(20px,3.2vw,48px)]";

/** Leader and follower-vault tapes. Illustrative data, labelled "Simulated preview". */
export function Tapes({ ref }: { ref?: Ref<TapesHandle> }) {
  const leader = useRef<LaneHandle>(null);
  const vault = useRef<LaneHandle>(null);

  useImperativeHandle(ref, () => ({
    pushLeader: (t) => leader.current?.push(t),
    pushVault: (t) => vault.current?.push(t),
  }));

  return (
    <div
      data-intro="tapes"
      role="group"
      aria-label="Simulated preview of a leader's trades and a follower vault's copies"
      className="relative z-[3] -mx-[clamp(20px,3.2vw,48px)] border-t-[1.5px] border-forest bg-cream"
    >
      <span className="absolute -top-[30px] right-[clamp(20px,3.2vw,48px)] font-mono text-[11px] uppercase tracking-[0.09em] text-muted">
        Simulated preview
      </span>
      <Tape
        label="Leader"
        dot={<b className="inline-block size-[14px] rounded-full bg-forest" />}
        readout={
          <>
            Avg lag <em>1.1s</em>
          </>
        }
      >
        <Lane ref={leader} kind="leader" />
      </Tape>
      <Tape
        label="Your vault"
        dot={<b className="inline-block size-[14px] rounded-full border-[3px] border-plum" />}
        readout={
          <>
            Keys held by ALONQ <em>0</em>
          </>
        }
      >
        <Lane ref={vault} kind="vault" />
      </Tape>
    </div>
  );
}

function Tape({ label, dot, readout, children }: { label: string; dot: ReactNode; readout: ReactNode; children: ReactNode }) {
  return (
    <div
      className={`grid h-[52px] grid-cols-[110px_minmax(0,1fr)] items-center border-b border-line last:border-b-0 lg:h-[58px] lg:grid-cols-[200px_minmax(0,1fr)_230px] ${pad}`}
    >
      <span className="flex items-center gap-[10px] font-mono text-[12px] uppercase tracking-[0.09em]">
        {dot}
        {label}
      </span>
      {/* The right-edge fade is the one gradient the brand allows: a mask, not a fill. */}
      <div className="relative h-full overflow-hidden [mask-image:linear-gradient(90deg,#000_80%,transparent)]">
        {children}
      </div>
      <span className="hidden text-right font-mono text-[12px] uppercase tracking-[0.08em] text-muted lg:block [&_em]:text-[14px] [&_em]:font-medium [&_em]:not-italic [&_em]:tracking-[0.02em] [&_em]:text-forest">
        {readout}
      </span>
    </div>
  );
}

function Lane({ ref, kind }: { ref?: Ref<LaneHandle>; kind: Kind }) {
  const lane = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [pushed, setPushed] = useState<Entry[]>([]);
  const nextId = useRef(0);
  const pending = useRef(false);

  useImperativeHandle(ref, () => ({
    push(trade) {
      pending.current = true;
      setPushed((prev) => [{ id: nextId.current++, trade }, ...prev].slice(0, MAX_ENTRIES));
    },
  }));

  // After each push: slide the whole lane in from minus (new entry width + gap), fade the new one in.
  useGSAP(
    () => {
      if (!pending.current) return;
      pending.current = false;
      if (window.matchMedia(REDUCE).matches) return;
      const items = Array.from(lane.current!.children) as HTMLElement[];
      const fresh = items[0];
      if (!fresh) return;
      const w = fresh.offsetWidth + GAP;
      gsap.killTweensOf(items);
      gsap.set(items, { x: 0 });
      gsap.fromTo(items, { x: -w }, { x: 0, duration: 0.75, ease: "alonq" });
      gsap.fromTo(fresh, { opacity: 0 }, { opacity: 1, duration: 0.5, delay: 0.15 });
    },
    { scope: lane, dependencies: [pushed] },
  );

  const entries = reduced && pushed.length === 0 ? prefill : pushed;

  return (
    <div ref={lane} className="absolute left-0 top-0 flex h-full items-center gap-[44px] whitespace-nowrap">
      {entries.map((e) => (
        <Fill key={e.id} kind={kind} trade={e.trade} />
      ))}
    </div>
  );
}

const tag = "rounded-[6px] px-2 py-1 font-mono text-[11px] uppercase tracking-[0.07em] text-forest";

function Fill({ kind, trade: t }: { kind: Kind; trade: Trade }) {
  return (
    <span className="inline-flex items-center gap-3 font-mono text-[14.5px] text-forest">
      {kind === "leader" ? (
        <>
          <span className="font-medium">{t.side}</span>
          <span>{t.ticker}</span>
          <span>
            {t.qty} @ {t.price}
          </span>
        </>
      ) : isSkipped(t) ? (
        <>
          <span className={`${tag} bg-butter`}>Skipped</span>
          <span>{t.ticker}</span>
          <span>{t.skip}</span>
        </>
      ) : (
        <>
          <span className={`${tag} bg-volt`}>Copied</span>
          <span className="font-medium">{t.side}</span>
          <span>{t.ticker}</span>
          <span>
            {t.copy.qty} @ {t.copy.price}
          </span>
          <span className="font-medium text-plum">+{t.copy.lag}</span>
        </>
      )}
    </span>
  );
}
