import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { listJournalPage } from "@/lib/career/workspace/adapters/journal";

/** The person's own journal entries (harness 4.6), shown as past work in their work list. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const offset = Number(req.nextUrl.searchParams.get("offset")) || 0;
    return NextResponse.json(await listJournalPage({ admin: getTalentSupabaseAdmin(), userId: user.id }, { offset }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to read past work" }, { status: 400 });
  }
}
