import type { ReactNode } from "react";
import { twMerge } from "tailwind-merge";

/**
 * Section label, e.g. "01 · The problem": mono, uppercase, with a 28px rule before it.
 * The rule uses currentColor, so a section can recolour both with one class (e.g. text-lilac).
 */
export function Kicker({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={twMerge(
        "m-0 mb-9 flex items-center gap-[14px] font-mono text-[12.5px] uppercase leading-[normal] tracking-[0.09em] text-muted before:h-px before:w-7 before:bg-current before:content-['']",
        className,
      )}
    >
      {children}
    </p>
  );
}
