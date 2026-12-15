import { NextRequest, NextResponse } from "next/server";
import { isInternalDomainEmail } from "@/lib/internalAccess";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { readShareTarget, recordOpportunityShareLog } from "@/lib/opportunityShare/server";
import { opportunityShareCareerHref } from "@/lib/opportunityShare/shared";
import { opportunityShareId, readOpportunityShareToken } from "@/lib/opportunityShare/token.server";

export const runtime = "nodejs";

/** Clock skew between the browser that pressed the button and the server that made the account. */
const SKEW_MS = 60_000;

/**
 * A signed-in Career user arriving from a share page's button (the token was kept in the browser through sign-up):
 * where Career opens the shared opportunity, and one `logs` row, opportunity_share_signup when the account was made
 * after the press, otherwise opportunity_share_open. `href` is null when the link no longer opens anything (an
 * unreadable token, a target that is no longer shareable, a closed posting).
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const share = readOpportunityShareToken(body?.token);
    if (!share) return NextResponse.json({ href: null });

    const admin = getTalentSupabaseAdmin();
    const { target, closed } = await readShareTarget(admin, share.kind, share.targetId);
    // A posting that has closed since is not opened: Career starts on its own page.
    const opens = Boolean(target) && !closed;
    const clickedAtMs = typeof body?.clickedAt === "string" ? Date.parse(body.clickedAt) : Number.NaN;
    const accountCreatedAtMs = user.created_at ? Date.parse(user.created_at) : Number.NaN;
    const signedUp =
      Number.isFinite(clickedAtMs) && Number.isFinite(accountCreatedAtMs) && accountCreatedAtMs >= clickedAtMs - SKEW_MS;
    if (!isInternalDomainEmail(user.email)) {
      await recordOpportunityShareLog(admin, {
        type: signedUp ? "opportunity_share_signup" : "opportunity_share_open",
        userId: user.id,
        meta: {
          shareId: opportunityShareId(body.token),
          kind: share.kind,
          targetId: share.targetId,
          sharerId: share.sharerId,
          viewerIsSharer: share.sharerId === user.id,
          opens,
          closed,
          clickedAt: Number.isFinite(clickedAtMs) ? new Date(clickedAtMs).toISOString() : null,
          accountCreatedAt: user.created_at ?? null,
        },
      });
    }
    return NextResponse.json({ href: opens ? opportunityShareCareerHref(target) : null });
  } catch (error) {
    console.error("[career:opportunity-share:arrive]", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
