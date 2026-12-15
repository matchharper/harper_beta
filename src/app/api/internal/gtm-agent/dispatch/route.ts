import { NextRequest, NextResponse } from "next/server";
import { gtmWritesEnabled } from "@/lib/gtmPlays/constants";
import { agentCronAuthorized } from "@/lib/gtmPlays/agent/cronAuth";
import { runAshleyReplies } from "@/lib/gtmPlays/agent/ashleyReply.server";
import { recordUnmatchedSkipped } from "@/lib/gtmPlays/agent/conversationViews.server";
import { syncAgentReplies } from "@/lib/gtmPlays/agent/replies.server";
import { syncReplyCards } from "@/lib/gtmPlays/agent/replyCards.server";
import { runAgentSendTick } from "@/lib/gtmPlays/agent/run.server";
import { runSeedChecks } from "@/lib/gtmPlays/agent/seedChecks.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

/**
 * Cron (5 min): the sending half of the #5 candidate outreach agent (/ops/gtm-plays tab 5; run.server.ts
 * runAgentSendTick): reactions, mails, follow-ups and company mails. New people are worked on by the work route, in a
 * call of its own (Shaun 11/30). Does nothing while the agent is off on /ops #5 or GTM writes are off on this server.
 * Replies in the team mailboxes are read first, also while the agent is off (mails already out still get answers), so
 * a reply stops a follow-up this tick would send; that read is bounded (about 25 s) and never fails the tick
 * (agent/replies.server.ts).
 */
export async function GET(req: NextRequest) {
  // The tick's time slices count from here (the reply read runs first): no new mail after ~240 s.
  const startedAt = Date.now();
  if (!agentCronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!gtmWritesEnabled()) return NextResponse.json({ ok: true, ran: false, reason: "writes_off" });
  const replies = await syncAgentReplies();
  // The mails it left unopened (not threaded to an agent mail), a count per day for /ops 로그 · 메일.
  await recordUnmatchedSkipped(replies.mailboxes ?? []);
  // Ashley answers the mails just read (agent/ashleyReply.server.ts): only while on (/ops); a candidate's mail when
  // agent/replyTiming.ts says (any hour while fresh), everything else inside the sending hours; at most ~60 s, so the
  // sending below keeps the rest of the tick; it never throws, so it can never fail the tick.
  const ashley = await runAshleyReplies({ budgetMs: 60_000, startedAt });
  // Slack's card of everyone who wrote or was answered just now (agent/replyCards.server.ts); it never throws.
  const cards = await syncReplyCards({ budgetMs: 20_000 });
  // 시드 점검 (E, Shaun 12/14, agent/seedChecks.server.ts): a few seed mails a tick through MailReach, on its own
  // days and hours; at most ~15 s, and it never throws (no key, no table yet: skipped with a note on /ops).
  const seeds = await runSeedChecks({ budgetMs: 15_000 });
  try {
    return NextResponse.json({ ok: true, replies, ashley, cards, seeds, ...(await runAgentSendTick({ startedAt, sendLeaseKilled: ashley.sendLeaseKilled })) });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "42P01") return NextResponse.json({ ok: true, ran: false, reason: "not_migrated" });
    console.error("[gtm-agent] dispatch failed", error);
    return NextResponse.json({ error: "GTM agent dispatch failed" }, { status: 500 });
  }
}
