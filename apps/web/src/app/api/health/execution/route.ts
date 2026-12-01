import { NextResponse } from "next/server";
import { INDEXER_URL } from "@/lib/traders/indexer-source";

/** The copy engine's recent callbacks, from the indexer (for the automation health view). 503 when it can't answer. */
export async function GET() {
  try {
    const res = await fetch(`${INDEXER_URL}/health/execution`, { signal: AbortSignal.timeout(12_000), cache: "no-store" });
    if (!res.ok) return NextResponse.json({ error: `The indexer answered ${res.status}.` }, { status: 502 });
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: "The indexer isn't reachable." }, { status: 503 });
  }
}
