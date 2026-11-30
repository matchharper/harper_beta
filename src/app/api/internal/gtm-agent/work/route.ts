import { NextRequest, NextResponse } from "next/server";
import { gtmWritesEnabled } from "@/lib/gtmPlays/constants";
import { agentCronAuthorized } from "@/lib/gtmPlays/agent/cronAuth";
import { runAgentWorkTick } from "@/lib/gtmPlays/agent/run.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

/**
 * Cron (5 min, two minutes after the dispatch route): the working half of the #5 candidate outreach agent
 * (run.server.ts runAgentWorkTick): email lookups that ended, job-page requests, new people from the DB and the
 * customer Roles, the run's people (postings, lookups, mails written) and a search. A call of its own so the sending
 * half never uses up its time (Shaun 11/30). Does nothing while the agent is off on /ops #5 or GTM writes are off.
 */
export async function GET(req: NextRequest) {
  // The tick's time slices count from here: no new person after ~170 s.
  const startedAt = Date.now();
  if (!agentCronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!gtmWritesEnabled()) return NextResponse.json({ ok: true, ran: false, reason: "writes_off" });
  try {
    return NextResponse.json({ ok: true, ...(await runAgentWorkTick({ startedAt })) });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "42P01") return NextResponse.json({ ok: true, ran: false, reason: "not_migrated" });
    console.error("[gtm-agent] work failed", error);
    return NextResponse.json({ error: "GTM agent work failed" }, { status: 500 });
  }
}
