import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { acceptCareerBackgroundRun, recoverCareerBackgroundRuns } from "@/lib/career/background/server";
import { recoverCareerEmailDeliveries } from "@/lib/career/background/delivery";
import { collectDueCareerWork } from "@/lib/career/schedules/server";
import { resumeCareerAgentAfterWork } from "@/lib/career/agentContinuation";
import { requestExternalMatchingSearch, recoverCareerMatchingSearches, publishCareerMatchingSearch } from "@/lib/career/matching/externalSearch";
import { recoverInternalEvaluations } from "@/lib/career/matching/internalScoring/backend";
import { recoverResourceOperations } from "@/lib/career/resources/queue";
import { admitUnseenCareerReplies } from "@/lib/career/background/unseenReply";
import { admitUnansweredCareerForms } from "@/lib/career/background/unansweredForm";
import { startPendingGmailReviews } from "@/lib/career/background/gmailReview";
import { recoverCareerCompletionEmails } from "@/lib/career/background/replyCompletionEmail";
import { tickConnections } from "@/lib/career/harper/connectionWakes";

export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: NextRequest) {
  const expected = process.env.INTERNAL_WORKER_API_SECRET?.trim();
  const actual = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
  if (!expected || Buffer.byteLength(actual) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected)))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json();
    const admin = getTalentSupabaseAdmin();
    if (body.action === "collect_due") {
      const maxNewRuns = body.maxNewRuns ?? 100;
      if (!Number.isSafeInteger(maxNewRuns) || maxNewRuns < 0)
        return NextResponse.json({ error: "maxNewRuns must be a non-negative integer" }, { status: 400 });
      // These scans have independent durable receipts. Do not spend the
      // function's 60-second budget waiting for each scan before starting the
      // next, or abandon the other scans when one fails.
      const scans = {
        work: () => collectDueCareerWork({ admin, limit: maxNewRuns }),
        matching: () => recoverCareerMatchingSearches(admin),
        internalMatching: () => recoverInternalEvaluations(),
        recovery: () => recoverCareerBackgroundRuns(admin),
        deliveries: () => recoverCareerEmailDeliveries(admin),
        resources: () => recoverResourceOperations(admin),
        // An optional notification must never withhold the collected work receipt above.
        unseenReplies: () => admitUnseenCareerReplies(admin).catch((error) => {
          console.warn("[career-agent] unseen reply scan deferred", String(error?.message ?? error));
          return { admitted: 0, deferred: 0, error: "deferred" };
        }),
        unansweredForms: () => admitUnansweredCareerForms(admin).catch((error) => {
          console.warn("[career-agent] unanswered form scan deferred", String(error?.message ?? error));
          return { admitted: 0, deferred: 0, error: "deferred" };
        }),
        gmailReviews: () => startPendingGmailReviews(admin, { limit: maxNewRuns }),
        completionEmails: () => recoverCareerCompletionEmails(admin).catch((error) => {
          console.warn("[career-agent] completion email scan deferred", String(error?.message ?? error));
          return { due: 0, deferred: 0, error: "deferred" };
        }),
        // Requests between people (src/lib/connections): nothing where connections are not available.
        connections: () => tickConnections(admin).catch((error) => {
          console.warn("[career-agent] connections scan deferred", String(error?.message ?? error));
          return { scanned: false, released: 0, connected: 0, quiet: 0, meetings: 0, error: "deferred" };
        }),
      };
      const results = await Promise.allSettled(Object.entries(scans).map(async ([name, scan]) => {
        const startedAt = Date.now();
        try {
          return await scan();
        } finally {
          console.info("[career-agent] maintenance scan", { name, durationMs: Date.now() - startedAt });
        }
      }));
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      const [work, matching, internalMatching, recovery, deliveries, resources, unseenReplies, unansweredForms, gmailReviews, completionEmails, connections] = results.map((result) =>
        result.status === "fulfilled" ? result.value : undefined
      );
      return NextResponse.json({ work, matching, internalMatching, recovery, deliveries, resources, unseenReplies, unansweredForms, gmailReviews, completionEmails, connections });
    }
    if (["evaluation_complete", "external_follow_evaluation", "external_evaluation_ready"].includes(body.action)) {
      const { data: run, error } = await (admin.from as any)("opportunity_discovery_run").select("*").eq("id", body.discoveryRunId).single();
      if (error) throw error;
      if (body.action === "external_evaluation_ready") {
        if (run.trigger !== "career_external_context" || !["completed", "failed", "cancelled"].includes(run.status) || !body.leaseToken || run.lease_token !== body.leaseToken) return NextResponse.json({ error: "Context preparation is not complete" }, { status: 409 });
        const { data: search, error: searchError } = await (admin.from as any)("external_recommendation_runs").select("id")
          .eq("id", run.trigger_payload.externalRunId).eq("talent_id", run.talent_id).single();
        if (searchError) throw searchError;
        await publishCareerMatchingSearch(search.id);
        return NextResponse.json({ accepted: true });
      }
      if (body.action === "external_follow_evaluation") {
        if (run.trigger !== "career_follow_external_evaluation" || run.status !== "running" || !body.leaseToken || run.lease_token !== body.leaseToken) return NextResponse.json({ error: "Evaluation lease changed" }, { status: 409 });
        const result = await requestExternalMatchingSearch({ admin, userId: run.talent_id, conversationId: run.conversation_id,
          operationId: run.trigger_payload.operationId, roleIds: run.trigger_payload.roleIds, sourceEvents: run.trigger_payload.sourceEvents });
        return NextResponse.json(result);
      }
      if (run.trigger !== "career_internal_evaluation" || ["queued", "running", "handed_off"].includes(run.status)) return NextResponse.json({ error: "Evaluation is not terminal" }, { status: 409 });
      if (run.trigger_payload?.parentReplyId && run.conversation_id) await resumeCareerAgentAfterWork({ admin, userId: run.talent_id,
        conversationId: run.conversation_id, replyId: run.trigger_payload.parentReplyId });
      return NextResponse.json({ accepted: true });
    }
    if (typeof body.discoveryRunId !== "string" || typeof body.leaseToken !== "string") return NextResponse.json({ error: "Run and lease are required" }, { status: 400 });
    return NextResponse.json(await acceptCareerBackgroundRun({ admin, discoveryRunId: body.discoveryRunId, leaseToken: body.leaseToken }));
  } catch (error) {
    console.error("[career-agent] internal dispatch failed", error);
    return NextResponse.json({ error: "Career dispatch failed" }, { status: 500 });
  }
}
