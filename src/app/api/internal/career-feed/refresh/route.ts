import { NextRequest, NextResponse } from "next/server";
import { agentCronAuthorized } from "@/lib/gtmPlays/agent/cronAuth";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { FEED_COLLECTORS, refreshCareerFeed, type FeedCollector } from "@/lib/career/feed/refresh";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * The daily refresh of the shared Career feed list (vercel.json cron). `?only=luma,market` runs those collectors
 * whatever the day; `?dryRun=1` collects and reports without saving.
 */
export async function GET(req: NextRequest) {
  if (!agentCronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const only = (req.nextUrl.searchParams.get("only") ?? "").split(",").map(key => key.trim())
    .filter((key): key is FeedCollector => (FEED_COLLECTORS as readonly string[]).includes(key));
  const result = await refreshCareerFeed({
    admin: getTalentSupabaseAdmin(),
    dryRun: ["1", "true"].includes(req.nextUrl.searchParams.get("dryRun") ?? ""),
    only: only.length ? only : undefined,
  });
  return NextResponse.json({ ran: result.ran, collected: result.collected, saved: result.saved, report: result.report });
}
