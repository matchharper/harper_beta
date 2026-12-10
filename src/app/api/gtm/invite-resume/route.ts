import { NextRequest, NextResponse } from "next/server";
import { readGtmInviteResume } from "@/lib/gtmPlays/inviteResume.server";
import { getRequestUser } from "@/lib/supabaseServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Signed-in only: the résumé the person attached to a reply to Ashley, as a file for /career/join's 자료 step to
 * upload like one they picked (204 when there is none, or the mail's link is another account's).
 */
export async function GET(request: NextRequest) {
  const viewer = await getRequestUser(request).catch(() => null);
  if (!viewer) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  try {
    const resume = await readGtmInviteResume({
      mailId: request.nextUrl.searchParams.get("m") ?? "", viewer, signal: AbortSignal.timeout(15_000),
    });
    if (!resume) return new NextResponse(null, { status: 204, headers: NO_STORE });
    return new NextResponse(new Uint8Array(resume.bytes), {
      headers: {
        ...NO_STORE,
        "Content-Type": resume.mimeType,
        "X-Content-Type-Options": "nosniff",
        "X-File-Name": encodeURIComponent(resume.fileName),
      },
    });
  } catch (error) {
    console.error("[gtm/invite-resume]", error);
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }
}
