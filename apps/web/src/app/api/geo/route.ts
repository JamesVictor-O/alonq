import type { NextRequest } from "next/server";
import { restrictedCountries } from "@/config/eligibility";

/**
 * The visitor's country from the host's geo header (Vercel or Cloudflare). Null locally or when the host
 * doesn't send one; the app then relies on the attestation alone. An IP check is a first line, not proof:
 * the attestation is what the user agrees to.
 */
export function GET(req: NextRequest) {
  const raw = req.headers.get("x-vercel-ip-country") ?? req.headers.get("cf-ipcountry");
  const country = raw && /^[A-Z]{2}$/.test(raw) ? raw : null;
  return Response.json(
    { country, restricted: country ? country in restrictedCountries : false },
    { headers: { "cache-control": "private, no-store" } },
  );
}
