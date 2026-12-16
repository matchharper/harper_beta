import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { searchOpenOpportunities } from "@/lib/career/matching/opportunitySearch.server";

export const runtime = "nodejs";

/** Open postings and companies matching ?q= that Harper has not reviewed for the signed-in person yet. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const query = req.nextUrl.searchParams.get("q") ?? "";
    return NextResponse.json(await searchOpenOpportunities(getTalentSupabaseAdmin(), user.id, query));
  } catch (error) {
    console.error("[career/matchings/search] Search failed", error);
    return NextResponse.json({ error: "Unable to search opportunities" }, { status: 500 });
  }
}
