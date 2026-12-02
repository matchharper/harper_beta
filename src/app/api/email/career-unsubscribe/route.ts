import { NextRequest, NextResponse } from "next/server";
import { unsubscribeCareerEmailByLink } from "@/lib/career/careerEmailSubscription.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The unsubscribe link in an email Harper's career agent sent on its own. Opening it shows the confirmation page
 * (/email/career-unsubscribe), so mail scanners that follow links do not unsubscribe anyone.
 */
export function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  url.pathname = "/email/career-unsubscribe";
  return NextResponse.redirect(url);
}

/** One-click unsubscribe from the mail app (RFC 8058 List-Unsubscribe-Post). The chat in Harper keeps working. */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const userId = String(form?.get("u") ?? req.nextUrl.searchParams.get("u") ?? "");
  const token = String(form?.get("t") ?? req.nextUrl.searchParams.get("t") ?? "");
  try {
    const result = await unsubscribeCareerEmailByLink({ token, userId });
    return new NextResponse(null, { status: result.ok ? 200 : 404 });
  } catch (error) {
    console.error("[career-unsubscribe] failed", error);
    return new NextResponse(null, { status: 500 });
  }
}
