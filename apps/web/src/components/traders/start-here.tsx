import Link from "next/link";
import type { Trader } from "@/lib/traders/types";
import { duration, HOUR, DAY, WEEK } from "@/lib/traders/stats";
import { plainPct, signedPct } from "@/lib/traders/format";
import { shortAddress } from "@/lib/traders/names";
import { copyHref, profileHref } from "./rows";

/** One plain-language reason a trader was suggested, from their numbers. */
export function reasonFor(t: Trader): string {
  const h = t.stats.medianHoldSec;
  const holdPart = h === null ? "Holds positions open" : h >= 2 * WEEK ? "Holds for weeks" : h >= DAY ? `Holds for ${duration(h)}` : h >= HOUR ? "Trades within the day" : "Trades fast";
  const dd = t.stats.maxDrawdown;
  const ddPart = dd < 0.0005 ? "no drawdown this month" : `${plainPct(dd)} worst drawdown`;
  const copied = t.stats.copiedPnlPct;
  return `${holdPart}, ${ddPart}${copied > 0.01 ? `; copies made ${signedPct(copied)} in 30 days` : ""}`;
}

export function StartHere({ traders }: { traders: Trader[] }) {
  if (traders.length === 0) return null;
  return (
    <section aria-labelledby="start-here" className="mb-12">
      <h2 id="start-here" className="m-0 mb-1 text-[22px] font-semibold">
        Start here
      </h2>
      <p className="m-0 mb-5 text-[15px] text-body">Three established traders with the best Copy fit and at least 60 days of history.</p>
      <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
        {traders.map((t) => (
          <li key={t.address} data-anim="card" className="flex flex-col rounded-[24px] bg-card p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={profileHref(t.address)} className="text-[19px] font-semibold leading-tight underline-offset-4 hover:underline">
                  {t.name}
                </Link>
                <p className="m-0 mt-1 font-mono text-[12.5px] text-muted">{shortAddress(t.address)}</p>
              </div>
              <span className="tabular-nums inline-flex h-11 min-w-14 items-center justify-center rounded-xl bg-volt/70 text-[18px] font-medium" aria-label={`Copy fit ${t.copyFit} out of 100`}>
                {t.copyFit}
              </span>
            </div>
            <p className="m-0 mb-6 mt-5 flex-1 text-[15.5px] leading-snug">{reasonFor(t)}.</p>
            <div className="flex gap-2">
              <Link href={copyHref(t.address)} className="inline-flex h-11 items-center rounded-2xl bg-forest px-5 text-[14.5px] font-semibold text-volt">
                Copy
              </Link>
              <Link href={profileHref(t.address)} className="inline-flex h-11 items-center rounded-2xl border border-hairline bg-card px-5 text-[14.5px] font-semibold hover:border-forest">
                View profile
              </Link>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
