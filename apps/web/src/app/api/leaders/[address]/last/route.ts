import { NextResponse, type NextRequest } from "next/server";
import { isAddress } from "viem";
import { INDEXER_URL } from "@/lib/traders/indexer-source";

/** When a leader last traded a Stock Token, from the indexer: { lastTradeAt: unix seconds | null }. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address, { strict: false })) return NextResponse.json({ error: "Not an address" }, { status: 400 });
  try {
    const res = await fetch(`${INDEXER_URL}/leaders/${address}/last`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return NextResponse.json({ lastTradeAt: null, unavailable: true }, { status: 502 });
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ lastTradeAt: null, unavailable: true }, { status: 503 });
  }
}
