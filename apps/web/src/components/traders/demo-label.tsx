import { Suspense } from "react";
import { connection } from "next/server";
import { sourceKind } from "@/lib/traders";

/**
 * "Demo data" while the source is the fixture. Read at request time (not baked into the prerendered shell),
 * so the label always matches the data the page shows, whatever TRADERS_SOURCE was at build time.
 */
export function DemoLabel() {
  return (
    <Suspense fallback={null}>
      <Label />
    </Suspense>
  );
}

async function Label() {
  await connection();
  if (sourceKind() !== "fixture") return null;
  return (
    <span
      title="Generated example data (TRADERS_SOURCE=fixture). Unset it to use real Robinhood Chain traders from the indexer."
      className="inline-flex items-center rounded-full bg-butter px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.09em] text-forest"
    >
      Demo data
    </span>
  );
}
