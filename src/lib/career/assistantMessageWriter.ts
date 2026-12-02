import { parseRecommendJobPostingStatusLog } from "@/lib/talentOnboarding/recommendJobPostingStatus";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { toTalentMessageResponse, type TalentMessageRow, type TalentMessageResponse } from "@/lib/talentOnboarding/models";
import { withIsMobile } from "@/lib/requestDevice";
import { CAREER_TURN_ACTIVITY, readCareerTurnEvents, type CareerTurnEvent, type CareerTurnToolCall } from "./turnDisplay";
import { readCareerTurnPlan, type CareerTurnPlanItem } from "./turnPlan";

/** A stable public activity row, followed by an append-only final reply.
 * Activity never enters model history or rolling summaries. The UI groups both
 * by replyId; a completed reply therefore remains new to append-ID readers.
 * What the reply says before any of its tools run is its preface: an ordinary
 * chat row (payload `careerPrefaceReplyId`) that stays in the conversation and
 * is shown above the reply's activity.
 */
export type CareerFinalMessage = Pick<TalentMessageRow, "content" | "thinking_logs" | "payload"> & { is_mobile?: boolean | null };

export async function createCareerAssistantMessageWriter(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  replyId: string;
  startedAt: string;
  isMobile?: boolean | null;
  check?: () => Promise<unknown>;
  commitFinal?: (message: CareerFinalMessage) => Promise<TalentMessageRow | undefined>;
  restoreActivity?: boolean;
  /** Direct transport; transient text never needs a DB round trip to be visible. */
  onLiveMessage?: (message: Omit<TalentMessageResponse, "id"> & { id: string }) => void;
  /** Local development only: the tool call behind the log at this index. */
  toolOfLog?: (index: number) => CareerTurnToolCall | undefined;
}) {
  const table = () => args.admin.from("talent_messages");
  const { data: previous, error } = args.restoreActivity === false ? { data: null, error: null } : await table().select("*")
    .eq("user_id", args.userId).eq("conversation_id", args.conversationId)
    .eq("message_type", CAREER_TURN_ACTIVITY)
    .eq("payload->>careerTextReplyId", args.replyId)
    .order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  let row = previous as TalentMessageRow | null;
  const previousPayload = row?.payload as Record<string, unknown> | undefined;
  const startedAt = typeof previousPayload?.workStartedAt === "string" ? previousPayload.workStartedAt : args.startedAt;
  let events = readCareerTurnEvents(previousPayload?.workEvents).slice(0, typeof previousPayload?.workCommittedEventCount === "number" ? previousPayload.workCommittedEventCount : undefined);
  // A resumed attempt continues the same reply, so its checklist continues too.
  let plan: CareerTurnPlanItem[] = readCareerTurnPlan(previousPayload?.workPlan) ?? [];
  let applicationCheck = previousPayload?.workApplicationCheck === true;
  // A resumed attempt numbers its model responses after the earlier attempt's.
  const toolCallOffset = Math.max(0, ...events.map(event => event.tool?.call ?? 0));
  let segment = "";
  let segmentStartedAt: string | undefined;
  let segmentChunks: Array<{ text: string; createdAt: string }> = [];
  let logs: string[] = Array.isArray(row?.thinking_logs) ? row.thinking_logs.filter((log): log is string => typeof log === "string") : [];
  let seenLogs: string[] = [];
  // Local development: the event each tool log became, so its end can be noted.
  const toolEvents = new Map<number, CareerTurnEvent>();
  let lastWriteAt = 0;
  let finished = false;
  let prefaced = false;
  let writes: Promise<unknown> = Promise.resolve();
  const appendLogs = (next: string[]) => {
    for (let i = seenLogs.length; i < next.length; i++) {
      const tool = args.toolOfLog?.(i);
      if (!parseRecommendJobPostingStatusLog(next[i])) {
        const event: CareerTurnEvent = { id: `tool:${events.length}`, kind: "tool", text: next[i], createdAt: new Date().toISOString(),
          ...(tool ? { tool: { name: tool.name, call: tool.call + toolCallOffset } } : {}) };
        events.push(event);
        if (tool) toolEvents.set(i, event);
      }
      logs.push(next[i]);
    }
    seenLogs = [...next];
  };
  const snapshot = (completed: boolean, includeSegment = true) => ({
    careerTextReplyId: args.replyId,
    workStartedAt: startedAt,
    workAttemptStartedAt: args.startedAt,
    workCompletedAt: completed ? new Date().toISOString() : null,
    workPending: !completed,
    workCommittedEventCount: events.length,
    ...(plan.length ? { workPlan: plan } : {}),
    ...(applicationCheck ? { workApplicationCheck: true } : {}),
    workEvents: [...events, ...(includeSegment && segment ? [{ id: `message:${events.length}`, kind: "message", text: segment, createdAt: segmentStartedAt, chunks: [...segmentChunks] } satisfies CareerTurnEvent] : [])],
  });
  const save = (completed: boolean, check = true) => {
    const payload = snapshot(completed);
    const thinking_logs = [...logs];
    const operation = writes.then(async () => {
      if (check && (await args.check?.()) === false) return null;
      const values = { content: "", thinking_logs, payload: payload as TalentMessageRow["payload"] };
      let query = row
        ? table().update(values).eq("id", row.id).eq("user_id", args.userId).eq("conversation_id", args.conversationId)
        : table().insert(withIsMobile({ ...values, conversation_id: args.conversationId, user_id: args.userId, role: "assistant", message_type: CAREER_TURN_ACTIVITY }, args.isMobile));
      const expectedAttempt = (row?.payload as Record<string, unknown> | undefined)?.workAttemptStartedAt;
      if (row && typeof expectedAttempt === "string") query = query.eq("payload->>workAttemptStartedAt", expectedAttempt);
      const result = await query.select("*").single();
      if (result.error || !result.data) throw result.error ?? new Error("Could not save Career activity");
      row = result.data as TalentMessageRow;
      lastWriteAt = Date.now();
      return row;
    });
    // Projection errors cannot poison later writes or replay external work.
    writes = operation.catch(() => undefined);
    return operation;
  };
  const display = async () => {
    lastWriteAt = Date.now();
    return save(false).catch(error => {
      console.warn("[career] Could not save turn display", args.replyId, error);
      return null;
    });
  };
  const live = () => {
    const message = toTalentMessageResponse({ id: 0, user_id: args.userId,
      conversation_id: args.conversationId, role: "assistant", content: "",
      message_type: CAREER_TURN_ACTIVITY, created_at: startedAt, thinking_logs: logs,
      payload: snapshot(false) as TalentMessageRow["payload"] });
    // The live UI already receives text as it arrives. Chunk timestamps remain
    // in the durable receipt for history playback, not every network frame.
    args.onLiveMessage?.({ ...message, workEvents: message.workEvents?.map(({ chunks: _chunks, ...event }) => event), id: `live:${args.replyId}` });
  };
  const progress = async (text: string, nextLogs: string[]) => {
    if (finished) return null;
    appendLogs(nextLogs);
    events.push({ id: `message:${events.length}`, kind: "message", text, createdAt: segmentStartedAt ?? new Date().toISOString(),
      ...(segment === text ? { chunks: [...segmentChunks] } : {}) });
    segment = "";
    segmentStartedAt = undefined;
    segmentChunks = [];
    live();
    return display();
  };
  const savedPreface = async () => {
    const { data, error } = await table().select("*")
      .eq("user_id", args.userId).eq("conversation_id", args.conversationId)
      .eq("message_type", "chat").eq("payload->>careerPrefaceReplyId", args.replyId)
      .order("id", { ascending: true }).limit(1).maybeSingle();
    if (error) throw error;
    return data as TalentMessageRow | null;
  };
  /** The reply's own first words, before any of its tools ran. A reply has one
   * preface; once it has any activity, later words are progress as before. */
  const preface = async (text: string, nextLogs: string[]): Promise<{ message: TalentMessageRow | null; activity: TalentMessageRow | null }> => {
    if (finished) return { message: null, activity: null };
    // A resumed attempt keeps the preface its first attempt already saved; when
    // that cannot be read, the words stay in the activity rather than repeat.
    if (prefaced || events.length > 0 || (await savedPreface().then(Boolean, () => true)))
      return { message: null, activity: await progress(text, nextLogs) };
    prefaced = true;
    // The streamed words move out of the activity into their own message.
    segment = "";
    segmentStartedAt = undefined;
    segmentChunks = [];
    const operation = writes.then(async () => {
      if ((await args.check?.()) === false) return null;
      const result = await table().insert(withIsMobile({
        conversation_id: args.conversationId, user_id: args.userId, role: "assistant",
        message_type: "chat", content: text,
        payload: { careerPrefaceReplyId: args.replyId } as TalentMessageRow["payload"],
      }, args.isMobile)).select("*").single();
      if (result.error || !result.data) throw result.error ?? new Error("Could not save Career preface");
      return result.data as TalentMessageRow;
    });
    writes = operation.catch(() => undefined);
    let message: TalentMessageRow | null;
    try {
      message = await operation;
    } catch (error) {
      // The words stay visible inside the activity instead.
      console.warn("[career] Could not save reply preface", args.replyId, error);
      return { message: null, activity: await progress(text, nextLogs) };
    }
    // Not inserted (the reply may no longer write): keep the words as progress
    // would, so a stopped activity still shows them.
    if (!message) return { message: null, activity: await progress(text, nextLogs) };
    appendLogs(nextLogs);
    live();
    // A saved activity may still show these words from while they streamed.
    return { message, activity: row ? await display() : null };
  };
  return {
    start: async () => { if (args.onLiveMessage) { live(); return null; } return display(); },
    async delta(text: string, nextLogs: string[]) {
      if (finished) return null;
      appendLogs(nextLogs);
      if (!segment) segmentStartedAt = new Date().toISOString();
      segmentChunks.push({ text, createdAt: new Date().toISOString() });
      segment += text;
      if (args.onLiveMessage) { live(); return null; }
      return Date.now() - lastWriteAt >= 1000 ? display() : null;
    },
    progress,
    preface,
    async finish(text: string, nextLogs: string[], payload?: Record<string, unknown>, completedEvents: CareerTurnEvent[] = [], commit = false) {
      appendLogs(nextLogs);
      for (const event of completedEvents) if (!events.some(existing => existing.id === event.id)) events.push(event);
      await writes;
      // Both paths return the same final projection, including for history reads.
      const finalMessage = () => withIsMobile({
        content: text, thinking_logs: logs,
        payload: { ...payload, ...snapshot(true, false),
          ...(segment ? { workFinalEvent: { id: `message:${events.length}`, kind: "message", text: segment, createdAt: segmentStartedAt, chunks: [...segmentChunks] } } : {}) } as TalentMessageRow["payload"],
      }, args.isMobile);
      let final = commit ? await args.commitFinal?.(finalMessage()) : undefined;
      if (!final) {
        if ((await args.check?.()) === false) return null;
        const { data: existing, error: readError } = await table().select("*")
          .eq("user_id", args.userId).eq("conversation_id", args.conversationId)
          .eq("message_type", "chat").eq("payload->>careerTextReplyId", args.replyId)
          .order("id", { ascending: false }).limit(1).maybeSingle();
        if (readError) throw readError;
        final = existing as TalentMessageRow | undefined;
        if (!final) {
          const { data, error } = await table().insert({
            conversation_id: args.conversationId, user_id: args.userId, role: "assistant",
            message_type: "chat", ...finalMessage(),
          }).select("*").single();
          if (error || !data) throw error ?? new Error("Could not save Career reply");
          final = data as TalentMessageRow;
        }
      }
      finished = true;
      segment = "";
      segmentStartedAt = undefined;
      segmentChunks = [];
      // Live-only replies never created a durable activity. Their final row
      // already carries the complete display snapshot; do not create an empty one.
      if (row) await save(true, false).catch(() => undefined);
      return final;
    },
    async suspend(nextLogs: string[] = []) {
      if (finished) return row;
      appendLogs(nextLogs);
      await writes;
      // A host deadline hands the same turn to its durable continuation; it
      // does not finish the user-visible work or append a final reply.
      const saved = await save(false);
      finished = true;
      return saved;
    },
    async interrupt() {
      if (finished) return row;
      await writes;
      if (!row && !segment && !events.length && !logs.length) return null;
      finished = true;
      return save(true, false);
    },
    /** Local development: the tool behind the log at this index returned. The next save carries it. */
    toolEnded(logIndex: number) {
      const event = toolEvents.get(logIndex);
      if (event && !event.endedAt) event.endedAt = new Date().toISOString();
    },
    readPlan: () => plan,
    async plan(next: CareerTurnPlanItem[]) {
      plan = next;
      if (finished) return null;
      if (args.onLiveMessage) { live(); return null; }
      return display();
    },
    readApplicationCheck: () => applicationCheck,
    /** The reply started reading an application form; the screen may use the wait. */
    async applicationCheck() {
      if (applicationCheck || finished) return null;
      applicationCheck = true;
      if (args.onLiveMessage) { live(); return null; }
      return display();
    },
    async logs(nextLogs: string[]) {
      if (finished) return null;
      appendLogs(nextLogs);
      if (args.onLiveMessage) {
        live();
        // Once Harper's words saved this activity, readers without the stream
        // (another tab, a reconnect) read it; it must not stop at those words.
        if (row) void display();
        return null;
      }
      return display();
    },
  };
}
