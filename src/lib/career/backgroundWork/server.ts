import { readCareerTurnEvents, type CareerTurnEvent } from "@/lib/career/turnDisplay";
import { stripCareerOpportunityMentionMetadata } from "@/lib/career/opportunityMentionText";
import { stripCareerMessageAttachmentMetadata } from "@/lib/career/messageAttachments";
import { readWork, workRpc, type WorkScope } from "@/lib/career/work/store";
import type { CareerBackgroundFace, CareerBackgroundWork, CareerBackgroundWorkMessage } from "./types";

type Row = Record<string, any>;
const db = (scope: WorkScope) => scope.admin.from.bind(scope.admin) as unknown as (table: string) => any;

/** Closed work stays (finished, or stopped) for a day: the tab page and the card under its reply still show what it did. */
const SHOWN_AFTER_CLOSE_MS = 24 * 60 * 60_000;
const OPEN = ["ready", "running", "waiting"];

/**
 * The face for the tool a run is using now (docs/career-background-apply-and-resume-tailoring-design-ko.md 3.6). Only
 * this table and HarperFace know the faces; anything else (between tools, finished work) shows the plain face.
 */
const READING_TOOLS = new Set([
  "web_search", "open_url", "get_role_context", "read_companies", "read", "search", "search_opportunities",
]);

function faceOf(args: { status: CareerBackgroundWork["status"]; tool: string | null; session?: string }): CareerBackgroundFace {
  if (args.status === "done" || args.status === "stopped") return "idle";
  if (args.session === "human") return "stuck";
  if (args.tool === "browser" || args.session === "running") return "browsing";
  if (args.tool && READING_TOOLS.has(args.tool)) return "reading";
  return args.status === "waiting" ? "scheduled" : "idle";
}

const sourceIds = (refs: unknown) => (Array.isArray(refs) ? refs : []).map(Number).filter(id => Number.isSafeInteger(id) && id > 0);

/** Only the name Harper gave for the person: the instruction is written for the run, often in another language. */
function titleOf(request: Row) {
  return typeof request.title === "string" ? request.title.trim() : "";
}

function messageOf(row: Row): CareerBackgroundWorkMessage {
  const formResponse = row.message_type === "career_form_response";
  return {
    id: Number(row.id),
    text: formResponse ? "" : stripCareerMessageAttachmentMetadata(stripCareerOpportunityMentionMetadata(String(row.content ?? ""))).trim(),
    kind: formResponse ? "form_response" : "message",
    createdAt: String(row.created_at ?? ""),
  };
}

/**
 * The person's delegated work in this conversation, for the background tab and the chat card: open work, and work
 * that finished or was stopped within the last day. Only public step labels leave the server, never a run's
 * transcript or its report.
 */
export async function readCareerBackgroundWork(scope: WorkScope, now = Date.now()): Promise<CareerBackgroundWork[]> {
  const since = new Date(now - SHOWN_AFTER_CLOSE_MS).toISOString();
  const { data: works, error } = await db(scope)("talent_external_operations")
    .select("id,status,revision,created_at,updated_at,request")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "delegated_work")
    .or(`status.in.(${OPEN.join(",")}),updated_at.gte.${since}`)
    .order("created_at", { ascending: true }).limit(20);
  if (error) throw error;
  if (!works?.length) return [];
  const ids: string[] = works.map((work: Row) => String(work.id));
  const messageIds = [...new Set(works.flatMap((work: Row) => sourceIds(work.request?.source_refs)))];
  const closed = works.filter((work: Row) => work.status === "completed");
  const [runs, sessions, messages, seen, deliveries] = await Promise.all([
    db(scope)("talent_external_operations")
      .select("id,parent_id,status,created_at,request->cleanup,request->cleanup_browser_session,result->activity")
      .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "career_invocation")
      .in("parent_id", ids).order("created_at", { ascending: true }).limit(100),
    db(scope)("talent_external_operations").select("id,status,updated_at,work_id:request->>work_id")
      .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "browser_session")
      .in("request->>work_id", ids).order("updated_at", { ascending: false }).limit(60),
    messageIds.length ? db(scope)("talent_messages").select("id,content,created_at,message_type,payload")
      .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("role", "user").in("id", messageIds)
      : Promise.resolve({ data: [], error: null }),
    db(scope)("career_conversation_seen").select("message_id")
      .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).maybeSingle(),
    readReportDeliveries(scope, closed),
  ]);
  for (const result of [runs, sessions, messages, seen]) if (result.error) throw result.error;
  const replies = await resultReplies(scope, closed, runs.data ?? [], deliveries);
  const seenId = Number(seen.data?.message_id ?? 0);
  const messageById = new Map<number, Row>((messages.data ?? []).map((row: Row) => [Number(row.id), row]));
  return works.map((work: Row): CareerBackgroundWork => {
    const request = work.request ?? {};
    const own = (runs.data ?? []).filter((run: Row) => run.parent_id === work.id && !run.cleanup && !run.cleanup_browser_session);
    const live = own.filter((run: Row) => run.status !== "completed");
    // The run doing the work, not one waiting its turn behind it (a change queues one that has not started).
    const started = live.filter((run: Row) => run.activity?.startedAt);
    const latest = (started.length ? started : live.length ? live : own).at(-1);
    const seenIds = new Set<string>();
    const events: CareerTurnEvent[] = own.flatMap((run: Row) => readCareerTurnEvents(run.activity?.events))
      .filter((event: CareerTurnEvent) => !seenIds.has(event.id) && Boolean(seenIds.add(event.id)));
    const ownSessions = (sessions.data ?? []).filter((row: Row) => row.work_id === work.id);
    const session = ownSessions.find((row: Row) => row.status !== "closed");
    const status: CareerBackgroundWork["status"] = work.status === "completed" ? "done" : work.status === "cancelled" ? "stopped"
      : work.status === "waiting" ? "waiting" : "running";
    const open = status === "running" || status === "waiting";
    const tool = open && typeof latest?.activity?.tool === "string" ? latest.activity.tool : null;
    const settled = status === "done" ? replies.get(String(work.id)) : undefined;
    const reply = settled?.reply;
    return {
      id: String(work.id),
      title: titleOf(request),
      status,
      needsYou: open && session?.status === "human",
      face: faceOf({ status, tool, session: session?.status }),
      startedAt: String(work.created_at),
      ...(open ? {} : { finishedAt: String(work.updated_at) }),
      ...(typeof request.origin_reply_id === "string" ? { originReplyId: request.origin_reply_id } : {}),
      messages: sourceIds(request.source_refs).flatMap(id => messageById.has(id) ? [messageOf(messageById.get(id)!)] : []),
      events,
      ...(session && open ? { browserSessionId: String(session.id) } : {}),
      browserSessionIds: ownSessions.map((row: Row) => String(row.id)),
      completionEmail: request.completionEmail === true,
      ...(reply ? { result: { messageId: Number(reply.id), seen: seenId >= Number(reply.id) } } : settled ? { result: { seen: true } } : {}),
    };
  });
}

type ReportDeliveries = { events: Row[]; inboxes: Row[] };

/**
 * The report events of runs in this conversation and the conversation runs that took events, since the closed work
 * began: read together with the work's runs, so the tab's status poll waits on one more round trip only for the rows.
 */
async function readReportDeliveries(scope: WorkScope, closed: Row[]): Promise<ReportDeliveries> {
  if (!closed.length) return { events: [], inboxes: [] };
  const began = closed.map(work => String(work.created_at)).sort()[0];
  const [events, inboxes] = await Promise.all([
    db(scope)("talent_external_operations").select("id,reference:request->>reference")
      .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "career_event")
      .eq("request->>kind", "delegated_result").gte("created_at", began).limit(200),
    db(scope)("talent_external_operations").select("id,status,delivered:provider_refs->event_ids")
      .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "career_invocation").is("parent_id", null)
      .gte("updated_at", began).order("updated_at", { ascending: true }).limit(300),
  ]);
  for (const result of [events, inboxes]) if (result.error) throw result.error;
  return { events: events.data ?? [], inboxes: inboxes.data ?? [] };
}

/**
 * Each finished work whose report is settled: with the reply that brought it (the conversation run that took its report
 * event, delegated_result referencing the work's run, and that run's last chat row), or with none when nothing more
 * comes. A reply to something else that finished first is not it. Work missing here is still on its way to the chat.
 */
async function resultReplies(scope: WorkScope, closed: Row[], runs: Row[], deliveries: ReportDeliveries) {
  const settled = new Map<string, { reply?: Row }>();
  const workRuns = runs.filter((run: Row) => closed.some(work => work.id === run.parent_id) && !run.cleanup && !run.cleanup_browser_session);
  const workOfRun = new Map<string, string>(workRuns.map((run: Row) => [String(run.id), String(run.parent_id)]));
  const workOfEvent = new Map<string, string>(deliveries.events.flatMap((event: Row) =>
    workOfRun.has(String(event.reference)) ? [[String(event.id), workOfRun.get(String(event.reference))!]] : []));
  // Every run has finished and none left a report (a run left over once the work closed ends without one).
  const reported = new Set(workOfEvent.values());
  for (const work of closed) {
    const own = workRuns.filter((run: Row) => run.parent_id === work.id);
    if (!reported.has(String(work.id)) && own.every((run: Row) => run.status === "completed")) settled.set(String(work.id), {});
  }
  const workOfReply = new Map<string, string>();
  const finishedReplies = new Set<string>();
  for (const inbox of deliveries.inboxes) {
    for (const eventId of Array.isArray(inbox.delivered) ? inbox.delivered.map(String) : []) {
      const workId = workOfEvent.get(eventId);
      if (!workId) continue;
      workOfReply.set(`invocation:${inbox.id}`, workId);
      if (inbox.status === "completed") finishedReplies.add(`invocation:${inbox.id}`);
    }
  }
  if (!workOfReply.size) return settled;
  const { data: rows, error: rowError } = await db(scope)("talent_messages").select("id,reply:payload->>careerTextReplyId")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("role", "assistant").eq("message_type", "chat")
    .in("payload->>careerTextReplyId", [...workOfReply.keys()]).order("id", { ascending: true });
  if (rowError) throw rowError;
  for (const row of rows ?? []) settled.set(workOfReply.get(String(row.reply))!, { reply: row });
  // A reply that took the report and finished without writing in the chat (stopped, or it only acted) leaves nothing to open.
  for (const [replyId, workId] of workOfReply) {
    if (finishedReplies.has(replyId) && !settled.get(workId)?.reply) settled.set(workId, {});
  }
  return settled;
}

/** The person stops it from the background tab: the same cancel the conversation's Harper would make, with their messages as its source. */
export async function stopCareerBackgroundWork(scope: WorkScope, workId: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const work = await readWork(scope, workId);
    if (work.conversation_id !== scope.conversationId) throw new Error("Work unavailable");
    if (["completed", "cancelled"].includes(work.status)) return work;
    try {
      const stopped = await workRpc(scope, "cancel", {
        work_id: work.id, expected_revision: work.revision, source_refs: sourceIds(work.request.source_refs),
      });
      const [{ releaseWorkBrowsers }, { publishCareerInvocations }] = await Promise.all([import("@/lib/career/work/resources"), import("@/lib/career/work/invocations")]);
      await releaseWorkBrowsers(scope, work.id, true).catch(error => console.warn("[career-work] Browser cleanup deferred", { workId, error: String(error) }));
      await publishCareerInvocations(scope).catch(() => undefined);
      return stopped;
    } catch (error) {
      // The run moved the work on while they pressed Stop; read it again once.
      if (attempt === 0 && String((error as Error)?.message ?? "").startsWith("Work revision conflict")) continue;
      throw error;
    }
  }
  throw new Error("The work changed while stopping; try again");
}

/**
 * Their choice to be emailed when the work finishes. The email itself is the existing completion email of the reply
 * that brings the result (replyCompletionEmail.ts): that reply inherits the choice (inheritWorkCompletionEmail).
 */
export async function setCareerBackgroundWorkEmail(scope: WorkScope, workId: string, enabled: boolean) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: row, error } = await db(scope)("talent_external_operations").select("id,status,revision,created_at,updated_at,request")
      .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "delegated_work").eq("id", workId).maybeSingle();
    if (error) throw error;
    if (!row) return null;
    const request = { ...(row.request ?? {}), completionEmail: enabled };
    // Written only over the revision just read: a change, a stop or the finish moves it (manage_career_work). Comparing
    // the whole request instead would put the instruction, often several kilobytes, into the request URL.
    const saved = await db(scope)("talent_external_operations").update({ request })
      .eq("id", workId).eq("user_id", scope.userId).eq("kind", "delegated_work")
      .eq("revision", row.revision).select("id");
    if (saved.error) throw saved.error;
    if (!saved.data?.length) continue;
    // It may have finished already: its result reply then gets the same choice.
    if (enabled && row.status === "completed") await emailFinishedResult(scope, row);
    return { enabled };
  }
  throw new Error("The work changed while saving its email choice");
}

async function emailFinishedResult(scope: WorkScope, work: Row) {
  const { data: runs, error } = await db(scope)("talent_external_operations")
    .select("id,parent_id,status,request->cleanup,request->cleanup_browser_session")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "career_invocation").eq("parent_id", work.id);
  if (error) throw error;
  const reply = (await resultReplies(scope, [work], runs ?? [], await readReportDeliveries(scope, [work]))).get(String(work.id))?.reply;
  const replyId = String(reply?.reply ?? "");
  const invocationId = replyId.replace(/^invocation:/, "");
  if (!invocationId || invocationId === replyId) return;
  const [{ changeCareerReplyRequest }, { scheduleCareerCompletionEmail }] = await Promise.all([
    import("@/lib/career/background/replyEmailChoice"), import("@/lib/career/background/replyCompletionEmail"),
  ]);
  const owner = { admin: scope.admin, userId: scope.userId };
  if (await changeCareerReplyRequest(owner, invocationId, request => ({ ...request, completionEmail: true })))
    await scheduleCareerCompletionEmail(owner, invocationId, "switched_on");
}

/**
 * A reply that delivered the result of work the person asked to be emailed about takes that choice, so the existing
 * completion email sends this reply when it stays unseen. Called once the reply's execution has completed.
 */
export async function inheritWorkCompletionEmail(scope: WorkScope, invocationId: string): Promise<boolean> {
  const { data: invocation, error } = await db(scope)("talent_external_operations").select("request,provider_refs")
    .eq("id", invocationId).eq("user_id", scope.userId).eq("kind", "career_invocation").maybeSingle();
  if (error) throw error;
  if (!invocation) return false;
  if (invocation.request?.completionEmail === true) return true;
  const eventIds = Array.isArray(invocation.provider_refs?.event_ids) ? invocation.provider_refs.event_ids.map(String) : [];
  if (!eventIds.length) return false;
  const { data: events, error: eventError } = await db(scope)("talent_external_operations").select("reference:request->>reference")
    .eq("user_id", scope.userId).eq("kind", "career_event").eq("request->>kind", "delegated_result").in("id", eventIds);
  if (eventError) throw eventError;
  const runIds = (events ?? []).map((event: Row) => String(event.reference)).filter(Boolean);
  if (!runIds.length) return false;
  const { data: runs, error: runError } = await db(scope)("talent_external_operations").select("parent_id")
    .eq("user_id", scope.userId).eq("kind", "career_invocation").in("id", runIds);
  if (runError) throw runError;
  const workIds = [...new Set((runs ?? []).map((run: Row) => String(run.parent_id ?? "")).filter(Boolean))];
  if (!workIds.length) return false;
  const { data: works, error: workError } = await db(scope)("talent_external_operations").select("id")
    .eq("user_id", scope.userId).eq("kind", "delegated_work").in("id", workIds).eq("request->>completionEmail", "true").limit(1);
  if (workError) throw workError;
  if (!works?.length) return false;
  const { changeCareerReplyRequest } = await import("@/lib/career/background/replyEmailChoice");
  return Boolean(await changeCareerReplyRequest({ admin: scope.admin, userId: scope.userId }, invocationId,
    request => ({ ...request, completionEmail: true })));
}
