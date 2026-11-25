import { NextResponse, type NextRequest } from "next/server";
import { INDEXER_URL } from "@/lib/traders/indexer-source";

/** Proxies the indexer's vault activity, so the browser never needs the indexer's address. */
export async function GET(req: NextRequest) {
  const addresses = req.nextUrl.searchParams.get("addresses") ?? "";
  try {
    const res = await fetch(`${INDEXER_URL}/vaults/activity?${new URLSearchParams({ addresses })}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return NextResponse.json({ error: `The indexer answered ${res.status}.` }, { status: 502 });
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: "The activity indexer isn't reachable right now." }, { status: 503 });
  }
}
