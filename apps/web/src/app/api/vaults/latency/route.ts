import { NextResponse } from "next/server";
import { INDEXER_URL } from "@/lib/traders/indexer-source";

/** The measured median copy latency over the last 7 days (null when there's no data: the app makes no claim). */
export async function GET() {
  try {
    const res = await fetch(`${INDEXER_URL}/vaults/latency`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return NextResponse.json({ medianSeconds: null }, { status: 502 });
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ medianSeconds: null }, { status: 503 });
  }
}
