import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { readEvaluatedOptions } from "@/lib/career/matching/evaluatedOptions.server";

export const runtime = "nodejs";

/** Every option Harper's searches scored for the signed-in person, postings and companies, highest score first. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await readEvaluatedOptions(getTalentSupabaseAdmin(), user.id));
  } catch (error) {
    console.error("[career/matchings/evaluated] Read failed", error);
    return NextResponse.json({ error: "Unable to load evaluated options" }, { status: 500 });
  }
}
