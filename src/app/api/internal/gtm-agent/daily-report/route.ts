import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { dailyReportMessage, reportLink, reportPeriod } from "@/lib/gtmPlays/agent/dailyReport";
import { AGENT_EXPERIMENTS } from "@/lib/gtmPlays/agent/experiments";
import { experimentReportMessage, postDueExperimentReports } from "@/lib/gtmPlays/agent/experimentReport.server";
import { kstClock } from "@/lib/gtmPlays/agent/people";
import { postToGtmTalent, rememberDailyReport } from "@/lib/gtmPlays/agent/slack.server";
import { agentDaily } from "@/lib/gtmPlays/agent/views.server";
import { GTM_HARPER_ORIGIN } from "@/lib/gtmPlays/shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function authorized(req: NextRequest) {
  const provided = Buffer.from((req.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim());
  return [process.env.CRON_SECRET?.trim(), process.env.INTERNAL_WORKER_API_SECRET?.trim()]
    .filter((secret): secret is string => Boolean(secret))
    .map((secret) => Buffer.from(secret))
    .some((secret) => provided.length === secret.length && timingSafeEqual(secret, provided));
}

/**
 * Cron (daily, 09:00 KST): the #5 agent's numbers for the last 7 days as a table in #gtm-talent, with a link that opens
 * /ops 하루별 성능 on the same days (agent/dailyReport.ts). Candidates' replies are posted under it as comments. Then
 * any A/B result due today (agent/experimentReport.server.ts), once each.
 * ?dryRun=1 returns the message without posting; ?experiment=<key>&dryRun=1 returns that test's result as it is now.
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const experimentKey = req.nextUrl.searchParams.get("experiment");
  if (experimentKey) {
    const test = AGENT_EXPERIMENTS.find((item) => item.key === experimentKey);
    if (!test) return NextResponse.json({ error: "Unknown experiment" }, { status: 404 });
    return NextResponse.json({ ok: true, posted: false, ...(await experimentReportMessage(test)) });
  }
  const period = reportPeriod(kstClock(new Date()).day);
  const daily = await agentDaily({ ...period, includeTest: false });
  if (!daily.available) return NextResponse.json({ ok: true, posted: false, reason: "not_migrated" });
  const { text, blocks } = dailyReportMessage({ days: daily.days, total: daily.total, link: reportLink(GTM_HARPER_ORIGIN, period) });
  const dryRun = ["1", "true"].includes(req.nextUrl.searchParams.get("dryRun") ?? "");
  if (dryRun) return NextResponse.json({ ok: true, posted: false, text, blocks });
  const posted = await postToGtmTalent(text, blocks);
  if (!posted.ok) {
    console.error("[gtm-agent] daily report not posted", posted.error);
    return NextResponse.json({ error: posted.error }, { status: posted.status });
  }
  // Replies go under this post (agent/replies.server.ts); if it is not kept, they go under the previous one.
  if (posted.ts) await rememberDailyReport(posted.ts, period).catch((error) => console.error("[gtm-agent] daily report not kept", error));
  const experiments = await postDueExperimentReports(new Date());
  return NextResponse.json({ ok: true, posted: true, experiments });
}
