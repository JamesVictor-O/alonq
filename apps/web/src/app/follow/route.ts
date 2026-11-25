import { NextResponse, type NextRequest } from "next/server";
import { followRedirect } from "@/lib/copy/follow-redirect";

/** The old "Follow a trader" page: copying now starts from the trader's profile. Old links keep working. */
export function GET(req: NextRequest) {
  return NextResponse.redirect(new URL(followRedirect(req.nextUrl.searchParams.get("leader")), req.url), 308);
}
