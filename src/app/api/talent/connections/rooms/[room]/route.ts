import { NextRequest, NextResponse } from "next/server";
import { ConnectionError } from "@/lib/connections/requests";
import { screenRoom, screenSession } from "@/lib/connections/screens";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";

/** One room as a member sees it: who is in it, its files and its requests. */
export async function GET(req: NextRequest, context: { params: Promise<{ room: string }> }) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const session = await screenSession(getTalentSupabaseAdmin(), user.id);
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    return NextResponse.json(await screenRoom(session, decodeURIComponent((await context.params).room)));
  } catch (error) {
    if (error instanceof ConnectionError) return NextResponse.json({ error: error.message }, { status: 404 });
    throw error;
  }
}
