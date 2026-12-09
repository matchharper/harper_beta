import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { normalizeLocale } from "@/i18n/localeResolution";
import { readExplorePersonal } from "@/lib/career/explore/server";
import { pickExploreCards } from "@/lib/career/explore/pick";

const NO_STORE = { "Cache-Control": "private, no-store" };
export const maxDuration = 60;

/**
 * Today's three home cards in the screen's language (`locale`, Korean unless English). A pick already made today in that
 * language is returned as is; the first visit of a day, or in another language, makes one.
 */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = getTalentSupabaseAdmin();
  const body = await req.json().catch(() => null) as { locale?: unknown } | null;
  const locale = normalizeLocale(body?.locale) === "en" ? "en" : "ko";
  try {
    const current = await readExplorePersonal(admin, user.id, new Date(), locale);
    if (!current.stale) return NextResponse.json({ picks: current.picks, pickedAt: current.pickedAt }, { headers: NO_STORE });
    const picked = await pickExploreCards(admin, user.id, { signal: req.signal, locale });
    return NextResponse.json(picked, { headers: NO_STORE });
  } catch (error) {
    console.error("[career/explore] pick failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Unable to pick explore cards" }, { status: 503 });
  }
}
