import { NextResponse } from "next/server";
import { LIMITS, runStudio, studio, type StudioRequest } from "@/lib/studio/leader";

/** Testnet Leader studio: which wallet trades, and its limits. */
export async function GET() {
  return NextResponse.json({ enabled: studio.enabled, leader: studio.leader, limits: LIMITS }, { headers: { "cache-control": "no-store" } });
}

/** One studio action, signed on the server as the testnet leader (lib/studio/leader.ts validates and limits it). */
export async function POST(request: Request) {
  let body: StudioRequest;
  try {
    body = (await request.json()) as StudioRequest;
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  if (!body || !["buy", "sell", "mint"].includes((body as { action?: string }).action ?? "")) {
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }
  const r = await runStudio(body);
  return r.ok ? NextResponse.json({ hash: r.hash, text: r.text }) : NextResponse.json({ error: r.error }, { status: r.status });
}
