import { toTalentMessageResponse, type TalentMessageRow } from "@/lib/talentOnboarding/models";
import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { z } from "zod";
import { parseCareerForm } from "@/lib/career/forms/schema";
import { projectCareerWorkActivity } from "@/lib/career/work/activity";
import { readCareerApplicationProgress } from "@/lib/career/applicationProgress/read.server";
import { readCareerBackgroundWork } from "@/lib/career/backgroundWork/server";

/** Small conversation projection; private execution transcripts never leave the server. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const conversationId = z
    .string()
    .uuid()
    .safeParse(req.nextUrl.searchParams.get("conversationId"));
  if (!conversationId.success)
    return NextResponse.json(
      { error: "Invalid conversation" },
      { status: 400 }
    );
  const admin = getTalentSupabaseAdmin();
  // Read the history watermark before the delivery snapshot. A message admitted
  // during these reads must not be marked delivered by an older inbox result.
  // It names the user too, so it reads alongside the ownership check.
  const [owned, latest] = await Promise.all([
    admin
      .from("talent_conversations")
      .select("id")
      .eq("user_id", user.id)
      .eq("id", conversationId.data)
      .maybeSingle(),
    admin
      .from("talent_messages")
      .select("id")
      .eq("user_id", user.id)
      .eq("conversation_id", conversationId.data)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (owned.error)
    return NextResponse.json(
      { error: "Conversation unavailable" },
      { status: 503 }
    );
  if (!owned.data)
    return NextResponse.json(
      { error: "Conversation unavailable" },
      { status: 404 }
    );
  // The open forms and the running turns are read once and also feed the application progress.
  const openForms = Promise.resolve((admin.rpc as any)("read_open_career_forms", {
    p_user_id: user.id,
    p_conversation_id: conversationId.data,
  }));
  const invocations = Promise.resolve((admin.from as any)("talent_external_operations")
    .select(
      "id,parent_id,created_at,request->cleanup,request->cleanup_browser_session,source_message_id:request->>source_message_id,input_message_ids:request->input_message_ids,delivered_input_message_ids:provider_refs->input_message_ids,delivered_event_ids:provider_refs->event_ids,result->activity,result->>last_error",
      { count: "exact" }
    )
    .eq("user_id", user.id)
    .eq("conversation_id", conversationId.data)
    .eq("kind", "career_invocation")
    .neq("status", "completed"));
  type TurnRow = { created_at?: string; cleanup?: boolean; cleanup_browser_session?: unknown; source_message_id?: string | null;
    input_message_ids?: unknown; activity?: { waitingForReply?: boolean } | null };
  const turnRows = invocations.then((result: { data?: TurnRow[] | null }) => result.data ?? []);
  // A Harper turn (not a cleanup), and one that is working (not on hold).
  const turn = (row: TurnRow) => !row.cleanup && !row.cleanup_browser_session;
  const working = (row: TurnRow) => turn(row) && !row.activity?.waitingForReply;
  // Live delegated works: a change to one (manage_work update) adds the person's message to its source_refs, and its
  // next turn starts from its first source, so the work itself holds that message.
  const liveWork = Promise.resolve((admin.from as any)("talent_external_operations")
    .select("id,request->>origin_reply_id,source_refs:request->source_refs", { count: "exact" })
    .eq("user_id", user.id)
    .eq("conversation_id", conversationId.data)
    .eq("kind", "delegated_work")
    .not("status", "in", "(completed,cancelled)"));
  const [forms, pending, work, completed, dependencies, applications, background] = await Promise.all([
    openForms,
    invocations,
    liveWork,
    (admin.from as any)("talent_external_operations")
      .select("id,updated_at")
      .eq("user_id", user.id)
      .eq("conversation_id", conversationId.data)
      .eq("kind", "career_invocation")
      .eq("status", "completed")
      .not("request", "cs", '{"cleanup":true}')
      .is("request->>cleanup_browser_session", null)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Stop in the chat ends this conversation's replies; a browser held by background work is stopped from its tab.
    (admin.from as any)("talent_external_operations").select("id", { count: "exact", head: true })
      .eq("user_id", user.id).eq("conversation_id", conversationId.data)
      .or("and(kind.eq.career_dependency,status.eq.reserved),and(kind.eq.browser_session,status.eq.human)")
      .is("request->>work_id", null),
    // The progress panel is an addition: a failed read leaves it empty and never fails the work status.
    readCareerApplicationProgress({
      admin,
      userId: user.id,
      conversationId: conversationId.data,
      openForms: openForms.then((result: { data?: { payload: unknown; created_at?: string }[] | null; error?: unknown }) =>
        result.error ? [] : (result.data ?? []).flatMap((row) => {
          const form = parseCareerForm(row.payload);
          return form ? [{ ...form, createdAt: row.created_at ?? null }] : [];
        })),
      // A working turn may still follow up a stopped run.
      turnStartedAt: turnRows.then((rows) => rows.filter(working).map((row) => row.created_at ?? "").filter(Boolean).sort()[0] ?? null),
      // The person's messages Harper here still holds, the same ids a Stop ends: each turn's queued or received input and
      // the message it started from, and each live delegated work's sources. A message that came while a turn finished is
      // handed to the next turn, so it is held all along, though that turn started after it. A turn on hold resumes by
      // itself, so it holds them too.
      turnMessageIds: Promise.all([turnRows, liveWork.then((result: { data?: { source_refs?: unknown }[] | null }) => result.data ?? [])])
        .then(([rows, works]) => [...new Set([
          ...rows.filter(turn).flatMap((row) => [
            ...(Array.isArray(row.input_message_ids) ? row.input_message_ids : []), ...(row.source_message_id ? [row.source_message_id] : [])]),
          ...works.flatMap((row) => Array.isArray(row.source_refs) ? row.source_refs : []),
        ].map(String))]),
      // A turn on hold (activity.ts: its checkpoint waits for a newer request handled first, or for browser_control,
      // which no tool creates today): a paused application then points to the chat instead of asking Harper again. The
      // hold names no application, so it is the whole conversation's.
      waitingForReply: turnRows.then((rows) => rows.some((row) => turn(row) && row.activity?.waitingForReply === true)),
      // A Stop queues one cleanup per open browser; until it runs, that browser is as good as closed.
      closingBrowserSessionIds: turnRows.then((rows) => [...new Set(rows.flatMap((row) =>
        typeof row.cleanup_browser_session === "string" ? [row.cleanup_browser_session] : []))]),
    }).catch((error: unknown) => {
      console.error("[career-work] Application progress unavailable", error instanceof Error ? error.message : String(error));
      return [];
    }),
    // Background work is an addition too: a failed read hides the tab and never fails the work status.
    readCareerBackgroundWork({ admin, userId: user.id, conversationId: conversationId.data }).catch((error: unknown) => {
      console.error("[career-work] Background work unavailable", error instanceof Error ? error.message : String(error));
      return [];
    }),
  ]);
  if (
    dependencies.error ||
    forms.error ||
    latest.error ||
    pending.error ||
    work.error ||
    completed.error
  )
    return NextResponse.json(
      { error: "Work status unavailable" },
      { status: 503 }
    );
  // Running output can be older than the latest history page after concurrent
  // inputs. Read it by invocation identity rather than relying on that page.
  // Only this conversation's own replies: a delegated run's steps come with background, and the reply that handed it
  // over has finished.
  const replyIds = [...new Set<string>((pending.data ?? []).filter((row: { parent_id?: string }) => !row.parent_id)
    .map((row: { id: string }) => `invocation:${row.id}`))];
  const displays = replyIds.length ? await admin.from("talent_messages")
    .select("*").eq("user_id", user.id).eq("conversation_id", conversationId.data)
    .in("message_type", ["career_turn_activity", "chat"])
    .in("payload->>careerTextReplyId", replyIds) : {data: [], error: null};
  if (displays.error) return NextResponse.json({error: "Work status unavailable"}, {status: 503});
  // Initial admission/startup is not an interruption. Only a turn that already
  // consumed input can keep a later message waiting for its next model call.
  const activeInputTurns = (pending.data ?? []).filter((row: {
    parent_id?: string | null;
    delivered_input_message_ids?: number[] | null;
    delivered_event_ids?: string[] | null;
    activity?: { waitingForReply?: boolean } | null;
  }) => !row.parent_id && !row.activity?.waitingForReply &&
    Boolean(row.delivered_input_message_ids?.length || row.delivered_event_ids?.length));
  return NextResponse.json({
    turns: (displays.data ?? []).map(row => toTalentMessageResponse(row as TalentMessageRow)),
    completionCursor: completed.data
      ? `${completed.data.id}:${completed.data.updated_at}`
      : null,
    forms: (forms.data ?? []).flatMap((row: { payload: unknown }) => {
      const form = parseCareerForm(row.payload);
      return form ? [form] : [];
    }),
    latestMessageId: latest.data?.id ?? null,
    hasActiveInputTurn: activeInputTurns.length > 0,
    pendingInputMessageIds: activeInputTurns.flatMap((row: {
      input_message_ids?: number[] | null;
      delivered_input_message_ids?: number[] | null;
    }) => {
      const delivered = new Set(row.delivered_input_message_ids ?? []);
      return (row.input_message_ids ?? []).filter(id => !delivered.has(id));
    }),
    pending: pending.count ?? 0,
    // The chat's Stop covers this conversation's own replies. Background work has its own Stop (its tab), so a Stop
    // meant for a reply never ends an application being prepared behind it.
    canStop: Boolean(
      dependencies.count ||
      // An unanswered review form is user input, not running automation.
      (pending.data ?? []).some(
        (row: { parent_id?: string | null; cleanup?: boolean; cleanup_browser_session?: string }) =>
          !row.parent_id && !row.cleanup && !row.cleanup_browser_session
      )
    ),
    activeInvocationIds: [...new Set([...(pending.data ?? []).filter((row: { parent_id?: string }) => !row.parent_id)
      .map((row: { id: string }) => row.id), ...replyIds.map(id => id.slice(11))])],
    activities: (pending.data ?? []).flatMap(
      (row: {
        id: string;
        parent_id?: string;
        created_at?: string;
        cleanup?: boolean;
        cleanup_browser_session?: string;
        activity?: { logs?: unknown; startedAt?: string; waitingForReply?: boolean };
      }) => row.parent_id ? [] :
        // A delegated run's steps show in its background tab and its chat card (background), not under the reply
        // that handed it over: that reply has finished, and a log growing under it would look like it is still working.
        projectCareerWorkActivity({
          id: row.id,
          created_at: row.created_at,
          request: {
            cleanup: row.cleanup,
            cleanup_browser_session: row.cleanup_browser_session,
          },
          result: { activity: row.activity },
        })
    ),
    retrying: (pending.data ?? []).some((row: { parent_id?: string; last_error?: string }) =>
      !row.parent_id && Boolean(row.last_error)
    ),
    applications,
    background,
  });
}
