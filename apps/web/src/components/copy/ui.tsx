"use client";

import { useId, type ReactNode } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { appChains } from "@/config/chains";
import type { TxState } from "./use-tx";

export const explorer = appChains[0].blockExplorers?.default.url ?? "";

export const primaryBtn =
  "inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-forest px-6 text-[15px] font-semibold text-volt transition-opacity disabled:pointer-events-none disabled:opacity-40";
export const secondaryBtn =
  "inline-flex h-11 items-center justify-center gap-2 rounded-2xl border-2 border-forest px-5 text-[14.5px] font-semibold text-forest transition-colors hover:bg-forest hover:text-volt disabled:pointer-events-none disabled:opacity-40";
export const linkBtn = "text-[14px] font-semibold underline underline-offset-4 disabled:opacity-40";

export function Note({ children, tone = "plain", id }: { children: ReactNode; tone?: "plain" | "warn" | "error"; id?: string }) {
  return (
    <p
      id={id}
      role={tone === "error" ? "alert" : undefined}
      className={twMerge(
        "m-0 rounded-2xl px-4 py-3 text-[14px] leading-relaxed",
        tone === "plain" && "bg-canvas text-body",
        tone === "warn" && "bg-butter/40 text-forest",
        tone === "error" && "bg-persimmon/15 text-persimmon-ink",
      )}
    >
      {children}
    </p>
  );
}

/** A field's error, right under it, tied to the input with aria-describedby. */
export function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return (
    <span id={id} className="mt-1.5 block text-[13.5px] font-normal leading-snug text-persimmon-ink">
      {children}
    </span>
  );
}

/** "1 of 3" plus a flat segmented bar. */
export function Progress({ step, total }: { step: number; total: number }) {
  return (
    <div className="flex items-center gap-4">
      <span className="tabular-nums shrink-0 text-[13px] font-medium text-muted">
        {step} of {total}
      </span>
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={twMerge("h-1.5 flex-1 rounded-full transition-colors duration-300", i < step ? "bg-forest" : "bg-hairline")} />
        ))}
      </div>
    </div>
  );
}

/** A number typed inside a sentence. */
export function InlineInput({
  label,
  value,
  onChange,
  error,
  prefix,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  prefix?: string;
}) {
  const id = useId();
  return (
    <span className="inline-flex items-baseline">
      {prefix}
      <input
        inputMode="decimal"
        aria-label={label}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
        style={{ width: `${Math.max(1, value.length) + 0.8}ch` }}
        className={twMerge(
          "tabular-nums mx-[0.15em] border-b-2 bg-volt/40 px-[0.1em] text-center outline-none focus:bg-volt",
          error ? "border-persimmon" : "border-forest",
        )}
      />
      {error && (
        <span id={`${id}-err`} className="sr-only">
          {error}
        </span>
      )}
    </span>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-2xl border-2 border-forest p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className="h-10 rounded-xl text-[14.5px] font-semibold transition-colors aria-checked:bg-forest aria-checked:text-volt"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The state of a running wallet flow: which step, what the wallet is waiting for, and what went wrong. */
export function TxProgress({ state, steps }: { state: TxState; steps: string[] }) {
  if (state.status === "idle" || state.status === "done") return null;
  const total = state.total;
  return (
    <div aria-live="polite" className="flex flex-col gap-3">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {steps.map((label, i) => {
          const done = i < state.index;
          const current = i === state.index;
          return (
            <li key={label} className={twMerge("flex items-center gap-3 rounded-2xl border-2 px-4 py-3 text-[14.5px]", current ? "border-forest" : "border-hairline")}>
              <span
                className={twMerge(
                  "grid size-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold",
                  done ? "bg-forest text-volt" : current ? "bg-volt" : "border border-line text-muted",
                )}
              >
                {done ? <Check size={14} strokeWidth={2.5} /> : i + 1}
              </span>
              <span className="flex-1">
                {total > 1 && <span className="text-muted">Step {i + 1} of {total}: </span>}
                <span className="font-semibold">{label}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {state.status === "wallet" && <Note>Confirm in your wallet.</Note>}
      {state.status === "pending" && (
        <Note>
          Waiting for the network to confirm.{" "}
          <TxLink hash={state.hash} />
        </Note>
      )}
      {state.status === "failed" && (
        <Note tone="error">
          {state.label} failed. {state.error} {state.hash && <TxLink hash={state.hash} />}
        </Note>
      )}
    </div>
  );
}

export function TxLink({ hash, children = "View on explorer" }: { hash: string; children?: ReactNode }) {
  return (
    <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-4">
      {children}
      <ArrowUpRight size={14} strokeWidth={2} aria-hidden="true" />
    </a>
  );
}
