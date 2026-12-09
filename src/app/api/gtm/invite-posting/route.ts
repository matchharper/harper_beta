import { NextRequest, NextResponse } from "next/server";
import { readGtmInviteStart } from "@/lib/gtmPlays/inviteFirstScreen.server";
import { readGtmInvitePage } from "@/lib/gtmPlays/invitePage.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * The posting a #4 후보 메일 was about, for the first screen after sign-up (null when there is none), and where the
 * short onboarding ends (landing: "chat" for an agent's coaching mail, "events" for a general mail of events only,
 * "opportunities" otherwise). `postings` lists every posting the mail proposed (company and title), for
 * /career/join's last screen.
 */
export async function GET(request: NextRequest) {
  try {
    const mailId = request.nextUrl.searchParams.get("m") ?? "";
    const [{ posting, landing }, page] = await Promise.all([
      readGtmInviteStart(mailId),
      readGtmInvitePage(mailId).catch(() => null),
    ]);
    const postings = (page?.postings ?? (page?.posting ? [page.posting] : []))
      .filter((item) => item.title)
      .map((item) => ({ companyName: item.companyName ?? null, title: item.title, location: item.location ?? null }));
    return NextResponse.json({ posting, landing, postings, senderName: page?.senderName ?? null }, { headers: NO_STORE });
  } catch (error) {
    console.error("[gtm/invite-posting]", error);
    return NextResponse.json({ posting: null, landing: "opportunities" }, { headers: NO_STORE });
  }
}
