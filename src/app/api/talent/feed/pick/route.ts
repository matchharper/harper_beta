import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { normalizeLocale } from "@/i18n/localeResolution";
import { pickCareerFeed } from "@/lib/career/feed/pick";
import { listCareerFeed } from "@/lib/career/feed/server";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Makes today's choice for the person when it is due, and answers with their feed as it then stands. */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null) as { locale?: string } | null;
  const locale = normalizeLocale(body?.locale) === "en" ? "en" : "ko";
  const admin = getTalentSupabaseAdmin();
  try {
    const picked = await pickCareerFeed({ admin, userId: user.id, signal: req.signal });
    return NextResponse.json({ ...(await listCareerFeed({ admin, userId: user.id, locale })), added: picked.added },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.warn("[career/feed] pick failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Unable to choose feed items" }, { status: 503 });
  }
}
