import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { syncPostmasterHistory } from "@/lib/gtmPlays/mailStatus/postmasterHistory.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function authorized(req: NextRequest) {
  const provided = Buffer.from((req.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim());
  return [process.env.CRON_SECRET?.trim(), process.env.INTERNAL_WORKER_API_SECRET?.trim()]
    .filter((secret): secret is string => Boolean(secret))
    .map((secret) => Buffer.from(secret))
    .some((secret) => provided.length === secret.length && timingSafeEqual(secret, provided));
}

/**
 * Cron (05:17 and 17:17 KST): Gmail's numbers for each sending domain from Google Postmaster Tools, kept day by day in
 * public.gmail_postmaster_stats (mailStatus/postmasterHistory.ts), with each run in public.gmail_postmaster_syncs.
 * ?dryRun=1 reads Google and writes nothing; ?days=N reads the last N days (at most 120) instead of the usual 14.
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const dryRun = ["1", "true"].includes(req.nextUrl.searchParams.get("dryRun") ?? "");
  const days = Number(req.nextUrl.searchParams.get("days"));
  const result = await syncPostmasterHistory({ dryRun, ...(Number.isFinite(days) && days > 0 ? { days } : {}) });
  return NextResponse.json({ ok: true, ...result });
}
