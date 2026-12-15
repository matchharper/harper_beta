import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { normalizeLocale } from "@/i18n/localeResolution";
import { listCareerFeed, reactToCareerFeed } from "@/lib/career/feed/server";
import { FEED_REACTIONS } from "@/lib/career/feed/types";

const NO_STORE = { "Cache-Control": "private, no-store" };
const reactionSchema = z.object({ id: z.string().uuid(), reaction: z.enum(FEED_REACTIONS) });

/** The person's feed as saved, in the screen's language (`?locale=`), and whether today's choice is still to make. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const locale = normalizeLocale(req.nextUrl.searchParams.get("locale")) === "en" ? "en" : "ko";
  try {
    return NextResponse.json(await listCareerFeed({ admin: getTalentSupabaseAdmin(), userId: user.id, locale }), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Unable to load the feed" }, { status: 503 });
  }
}

/** The person's own reaction to one item: seen, opened or removed. */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = reactionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  try {
    return NextResponse.json(await reactToCareerFeed({ admin: getTalentSupabaseAdmin(), userId: user.id, ...parsed.data }), { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Unable to save reaction" }, { status: 503 });
  }
}
