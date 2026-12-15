import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { isPostingRoleId } from "@/lib/career/postingLinks";
import { readShareTarget } from "@/lib/opportunityShare/server";
import { opportunitySharePath } from "@/lib/opportunityShare/shared";
import { createOpportunityShareToken, opportunityShareId } from "@/lib/opportunityShare/token.server";

export const runtime = "nodejs";

/**
 * A share link for one opportunity (lib/opportunityShare): a public posting (kind role, a company_roles id) or a
 * company (kind company, a company_workspace id). Nothing is stored; the token carries the target and the sharer.
 * Refused with 403 `internal`/`test_only` for what is not public, 404 `not_found` for what does not exist.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const kind = body?.kind === "company" ? "company" : body?.kind === "role" ? "role" : null;
    const targetId = typeof body?.targetId === "string" ? body.targetId.trim() : "";
    if (!kind || !isPostingRoleId(targetId)) return NextResponse.json({ error: "bad_request" }, { status: 400 });

    const { decision } = await readShareTarget(getTalentSupabaseAdmin(), kind, targetId);
    if (!decision.ok) {
      return NextResponse.json({ error: decision.reason }, { status: decision.reason === "not_found" ? 404 : 403 });
    }
    const token = createOpportunityShareToken({ kind, targetId, sharerId: user.id });
    return NextResponse.json({ path: opportunitySharePath(token), shareId: opportunityShareId(token) });
  } catch (error) {
    console.error("[career:opportunity-share]", error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
