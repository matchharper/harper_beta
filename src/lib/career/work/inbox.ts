import type { CareerDocumentImage } from "@/lib/talentOnboarding/documentImages.server";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { formatTalentMessageContentForModel } from "../messageForModel";
import type { CareerInputInbox, CareerReplyCheckpoint } from "../capabilities/runtime";
import type { CareerConversationEvent } from "./events";
import { readWork, type WorkScope } from "./store";

export type CareerInboxSnapshot = {
  messages: TalentMessageRow[];
  deliveredIds: number[];
  inputIds: number[];
  completed: boolean;
  historyBeforeMessageId?: number;
  events?: CareerConversationEvent[];
  deliveredEventIds?: string[];
};

export async function readCareerInbox(scope: WorkScope, invocationId: string): Promise<CareerInboxSnapshot> {
  const { data, error } = await (scope.admin.rpc as any)("read_career_inbox", {
    p_user_id: scope.userId, p_conversation_id: scope.conversationId, p_invocation_id: invocationId,
  });
  if (error) throw error;
  return data;
}

export function formatCareerInboxMessages(messages: TalentMessageRow[], options: { preferredLocale?: string | null; timeZone?: string | null } = {}) {
  return messages.map(message => {
    // Hiding a row is a display action, not withdrawal of its authenticated input.
    const payload = message.payload && typeof message.payload === "object" && !Array.isArray(message.payload)
      ? { ...message.payload, hidden: false } : message.payload;
    const action = (payload as Record<string, any> | null)?.careerInputAction;
    const selectedMatchingId = (payload as { selectedMatchingId?: unknown } | null)?.selectedMatchingId;
    const references = [
      typeof selectedMatchingId === "string" ? `Selected matching: ${selectedMatchingId}.` : "",
      Array.isArray(action?.documentIds) && action.documentIds.length ? `Attached owned documents: ${action.documentIds.join(", ")}.` : "",
      action?.conversationStarterId ? `Selected conversation topic: ${action.conversationStarterId}.` : "",
      action?.companyRequestId ? `This message refers to company request ${action.companyRequestId}.` : "",
      action?.coachingActivityAction ? `Selected coaching card action: ${action.coachingActivityAction.action}; activityMessageId ${action.coachingActivityAction.activityMessageId}; expectedRevision ${action.coachingActivityAction.expectedRevision}; channel ${action.coachingActivityAction.channel ?? "chat"}. The executor checks the current revision.` : "",
    ].filter(Boolean).join("\n");
    return `User message ${message.id}:\n${formatTalentMessageContentForModel({ ...message, payload }, {
      ...options, includeCreatedAt: true, preserveUserText: true,
      currentInput: true,
    })}${references ? `\n${references}` : ""}`;
  }).join("\n\n");
}

/** Messages stay in their original rows. Only delivery receipts live in the execution. */
export function createCareerInputInbox(args: {
  read: () => Promise<CareerInboxSnapshot>;
  save: (checkpoint: CareerReplyCheckpoint) => Promise<void>;
  deliveredIds: number[];
  deliveredEventIds?: string[];
  readEvents?: (events: CareerConversationEvent[]) => Promise<string>;
  readImages?: (messages: TalentMessageRow[]) => Promise<CareerDocumentImage[]>;
  readContext?: (messages: TalentMessageRow[]) => Promise<string>;
  preferredLocale?: string | null;
  timeZone?: string | null;
}): CareerInputInbox {
  const delivered = new Set(args.deliveredIds);
  const deliveredEvents = new Set(args.deliveredEventIds ?? []);
  return {
    messageIds: () => [...delivered],
    eventIds: () => [...deliveredEvents],
    async hasPending() {
      const snapshot = await args.read();
      return snapshot.messages.some(message => !delivered.has(message.id)) ||
        (snapshot.events ?? []).some(event => !deliveredEvents.has(event.id));
    },
    async append(messages) {
      const snapshot = await args.read();
      if (snapshot.completed) throw new Error("Conversation execution already completed");
      const pending = snapshot.messages.filter(message => !delivered.has(message.id));
      const events = (snapshot.events ?? []).filter(event => !deliveredEvents.has(event.id));
      if (!pending.length && !events.length) return false;
      const context = await args.readContext?.(pending);
      const eventContext = events.length ? await args.readEvents?.(events) : undefined;
      if (events.length && !eventContext) throw new Error("Execution event projection unavailable");
      const images = await args.readImages?.(pending);
      if (pending.length) {
        // An additional input may arrive in this same execution. Earlier images
        // belong only to the input that supplied them.
        for (const row of messages) if (row && typeof row === "object" && "careerImages" in row) delete row.careerImages;
      }
      messages.push({ ...(images?.length ? { careerImages: images } : {}), role: "user", content: [formatCareerInboxMessages(pending, args), context, eventContext].filter(Boolean).join("\n\n") });
      for (const message of pending) delivered.add(message.id);
      for (const event of events) deliveredEvents.add(event.id);
      return true;
    },
    save: args.save,
  };
}

const sourceIds = (refs: unknown) => (Array.isArray(refs) ? refs : []).map(Number).filter(id => Number.isSafeInteger(id) && id > 0);

/**
 * The input of a delegated run: changes to its work. The conversation that handed the work over changes it with
 * delegate's replaces (a second application, a code the person sent). The run reads that change at its next step and
 * carries it on in the same transcript, with what it has already done, instead of a new run starting over. The work's
 * person messages are the messages delivered to the run, so its tools act with them as their source.
 */
export function createCareerWorkInbox(args: {
  scope: WorkScope;
  /** Moved forward to the revision each change brings; the run's tools and report read it. */
  work: { id: string; revision: number };
  sourceIds: number[];
  save: (checkpoint: CareerReplyCheckpoint) => Promise<void>;
  preferredLocale?: string | null;
  timeZone?: string | null;
}): CareerInputInbox {
  const delivered = new Set(args.sourceIds);
  const startedAt = args.work.revision;
  // The sources the run started with are already in its task; only ones a later change adds are new.
  const initial = readWork(args.scope, args.work.id).then(work => {
    if (work.revision <= startedAt) for (const id of sourceIds(work.request.source_refs)) delivered.add(id);
  }).catch(() => undefined);
  const open = (status: string) => !["completed", "cancelled"].includes(status);
  return {
    messageIds: () => [...delivered],
    eventIds: () => [],
    async hasPending() {
      const work = await readWork(args.scope, args.work.id);
      return open(work.status) && work.revision > args.work.revision;
    },
    async append(messages) {
      await initial;
      const work = await readWork(args.scope, args.work.id);
      if (!open(work.status) || work.revision <= args.work.revision) return false;
      const added = sourceIds(work.request.source_refs).filter(id => !delivered.has(id));
      const rows = added.length ? await args.scope.admin.from("talent_messages").select("*")
        .eq("user_id", args.scope.userId).eq("conversation_id", args.scope.conversationId).eq("role", "user")
        .in("id", added).order("id", { ascending: true }) : { data: [], error: null };
      if (rows.error) throw rows.error;
      const change = String(work.request.change ?? work.request.instruction ?? "").trim();
      messages.push({ role: "user", content: [
        `The conversation that handed you this work changed it while you were working (revision ${args.work.revision} → ${work.revision}). This is the same work: carry the change on in this run, together with what you have already done, and report on all of it.`,
        change ? `Its instruction now:\n${change}` : "",
        rows.data?.length ? formatCareerInboxMessages(rows.data as TalentMessageRow[], args) : "",
      ].filter(Boolean).join("\n\n") });
      for (const id of added) delivered.add(id);
      args.work.revision = work.revision;
      return true;
    },
    save: checkpoint => args.save({ ...checkpoint, workRevision: args.work.revision }),
  };
}
