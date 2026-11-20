import type { NextRequest } from "next/server";
import { isAddress, verifyMessage, type Address, type Hex } from "viem";

/**
 * Wallet claims, STUB: verifies the signature and keeps claims in memory (lost on restart, not shared
 * across server instances). Replace with a database and a review step before claims show publicly.
 */
const claims = new Map<string, { handle: string; at: string }>();

const HANDLE = /^[A-Za-z0-9_]{1,15}$/;

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { address?: string; handle?: string; message?: string; signature?: string } | null;
  if (!body?.address || !isAddress(body.address) || !body.handle || !HANDLE.test(body.handle) || !body.message || !body.signature)
    return Response.json({ error: "Missing or invalid fields." }, { status: 400 });
  const address = body.address as Address;
  if (!body.message.includes(address) || !body.message.includes(`@${body.handle}`))
    return Response.json({ error: "The message doesn't match this claim." }, { status: 400 });
  const issued = /Issued At: (.+)/.exec(body.message)?.[1];
  if (!issued || Math.abs(Date.parse(issued) - Date.now()) > 10 * 60_000)
    return Response.json({ error: "The signature has expired. Sign again." }, { status: 400 });
  const valid = await verifyMessage({ address, message: body.message, signature: body.signature as Hex }).catch(() => false);
  if (!valid) return Response.json({ error: "The signature isn't from this wallet." }, { status: 401 });
  const claim = { handle: body.handle, at: new Date().toISOString() };
  claims.set(address.toLowerCase(), claim);
  return Response.json({ ok: true, ...claim });
}

export function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.toLowerCase() ?? "";
  return Response.json({ claim: claims.get(address) ?? null }, { headers: { "cache-control": "no-store" } });
}
