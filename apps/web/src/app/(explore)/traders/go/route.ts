import { NextResponse, type NextRequest } from "next/server";
import { getAddress, isAddress } from "viem";
import { getTraderSource } from "@/lib/traders";
import { resolveEns } from "@/lib/traders/ens";

/**
 * The search box's target. A valid address always opens its profile (indexed or not); an ENS name resolves
 * to one; a claimed handle or name opens the matching trader. Anything else goes back with a message.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  // copy=1 (e.g. Overview's "paste an address to copy"): open the profile with the copy panel up.
  const copy = req.nextUrl.searchParams.get("copy") === "1";
  const go = (path: string) => NextResponse.redirect(new URL(copy && path.startsWith("/traders/0x") ? `${path}?copy=1` : path, req.url), 303);
  if (!q) return go("/traders");
  if (isAddress(q, { strict: false })) return go(`/traders/${getAddress(q)}`);
  if (/^[^\s@]+\.[a-z]{2,}$/i.test(q)) {
    const address = await resolveEns(q);
    if (address) return go(`/traders/${address}`);
  } else {
    const hits = await (await getTraderSource()).search(q);
    const exact = hits.find((t) => t.handle?.toLowerCase() === q.replace(/^@/, "").toLowerCase());
    const hit = exact ?? (hits.length === 1 ? hits[0] : undefined);
    if (hit) return go(`/traders/${hit.address}`);
  }
  return go(`/traders?${new URLSearchParams({ q, notfound: "1" })}`);
}
