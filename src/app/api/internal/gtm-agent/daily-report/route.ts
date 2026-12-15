import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDefaultTalentGtmReportDate } from "@/lib/growthTalentGtmReport";
import { agentAlert } from "@/lib/gtmPlays/agent/alerts.server";
import { dailyReportMessages, type SlackMessage } from "@/lib/gtmPlays/agent/dailyReport";
import { readDailyReport } from "@/lib/gtmPlays/agent/dailyReport.server";
import { AGENT_EXPERIMENTS } from "@/lib/gtmPlays/agent/experiments";
import { experimentReportMessage, postDueExperimentReports } from "@/lib/gtmPlays/agent/experimentReport.server";
import { syncReplyCards } from "@/lib/gtmPlays/agent/replyCards.server";
import { postToGtmTalent, rememberDailyReport } from "@/lib/gtmPlays/agent/slack.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

function authorized(req: NextRequest) {
  const provided = Buffer.from((req.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim());
  return [process.env.CRON_SECRET?.trim(), process.env.INTERNAL_WORKER_API_SECRET?.trim()]
    .filter((secret): secret is string => Boolean(secret))
    .map((secret) => Buffer.from(secret))
    .some((secret) => provided.length === secret.length && timingSafeEqual(secret, provided));
}

/**
 * Cron (daily, 09:00 KST): the talent GTM report of the day before in #gtm-talent (agent/dailyReport.ts), its tables as
 * comments, then the reply cards still waiting for a person moved under it. Then any A/B result due today
 * (agent/experimentReport.server.ts), once each.
 * ?dryRun=1 returns the messages without posting (&date=YYYY-MM-DD for another day);
 * ?experiment=<key>&dryRun=1 returns that test's result as it is now.
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const experimentKey = req.nextUrl.searchParams.get("experiment");
  if (experimentKey) {
    const test = AGENT_EXPERIMENTS.find((item) => item.key === experimentKey);
    if (!test) return NextResponse.json({ error: "Unknown experiment" }, { status: 404 });
    return NextResponse.json({ ok: true, posted: false, ...(await experimentReportMessage(test)) });
  }
  const dryRun = ["1", "true"].includes(req.nextUrl.searchParams.get("dryRun") ?? "");
  const asked = dryRun ? req.nextUrl.searchParams.get("date") : null;
  const date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : getDefaultTalentGtmReportDate();

  let report: { posted: boolean; error?: string };
  try {
    const { main, comments } = dailyReportMessages(await readDailyReport(date));
    if (dryRun) return NextResponse.json({ ok: true, posted: false, main, comments });
    report = await post(main, comments, date);
  } catch (error) {
    if (dryRun) throw error;
    report = { posted: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (report.error) {
    console.error("[gtm-agent] daily report", report.error);
    await agentAlert("daily_report", report.error);
  }
  const cards = await syncReplyCards({ budgetMs: 60_000 });
  const experiments = await postDueExperimentReports(new Date());
  return NextResponse.json({ ok: !report.error, ...report, cards, experiments }, { status: report.error ? 500 : 200 });
}

/** The message, then its comments in order. A comment Slack refuses does not hold the others. */
async function post(main: SlackMessage, comments: SlackMessage[], date: string): Promise<{ posted: boolean; error?: string }> {
  const posted = await postToGtmTalent(main.text, main.blocks);
  if (!posted.ok || !posted.ts) return { posted: false, error: posted.ok ? "Slack gave no ts" : posted.error };
  // The reply cards go under this message; if it is not kept, they go under the previous one.
  await rememberDailyReport(posted.ts, date).catch((error) => console.error("[gtm-agent] daily report not kept", error));
  const failed: string[] = [];
  for (const comment of comments) {
    const sent = await postToGtmTalent(comment.text, comment.blocks, { threadTs: posted.ts });
    if (!sent.ok) failed.push(`${comment.text}: ${sent.error}`);
  }
  return { posted: true, ...(failed.length ? { error: `댓글을 올리지 못했어요 · ${failed.join(" · ")}` } : {}) };
}
