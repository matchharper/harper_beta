import { NextRequest, NextResponse } from "next/server";
import { readGtmMailRecipient } from "@/lib/talentOnboarding/emailCode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The address a Harper candidate mail went to (?m=<mail id>), for /career/join's email step: filled in and still
 * editable. null for an unknown, unsent or expired mail.
 */
export async function GET(request: NextRequest) {
  const email = await readGtmMailRecipient(request.nextUrl.searchParams.get("m")).catch(() => null);
  return NextResponse.json({ email }, { headers: { "Cache-Control": "private, no-store" } });
}
