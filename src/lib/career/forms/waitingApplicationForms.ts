/**
 * Application forms left waiting when the person writes about something else (Shaun 12/10: instead of an email, the
 * reply to that message asks lightly whether to go on with the application or drop it). 11/24-12/07: of 122
 * application review forms left unanswered, 21 belonged to people who went on chatting in the same conversation; the
 * unanswered-form email waits only for people who wrote nothing since (20261127110000), and nothing else brought the
 * form back. A form counts once: one reply has shown it, and this message is the first they wrote after that reply,
 * so a later message is not asked again.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { formatEventTime } from "@/lib/career/events/render";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";
import { shownFormIds } from "./replyFormMarkers";

/** What the person writes in the conversation, as opposed to a form answer, a card action or a signup record. */
const WRITTEN_TYPES = ["chat", TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST];

type MessageRow = { id: number; created_at?: string | null; content?: string | null };
/** An open application form (forms/server.ts readOpenApplicationForms): messageId is its open revision's message. */
export type OpenApplicationForm = { formId: number; title: string; messageId: number; createdAt: string };
export type WaitingApplicationForm = { formId: number; title: string; shownAt: string };

/**
 * The open application forms the person wrote past: saved before this message, shown by exactly one chat reply before
 * it, with no message of theirs between that reply and this one. Pure.
 */
export function waitingApplicationForms(args: {
  messageId: number;
  forms: readonly Pick<OpenApplicationForm, "formId" | "title" | "messageId">[];
  replies: readonly MessageRow[];
  written: readonly Pick<MessageRow, "id">[];
}): WaitingApplicationForm[] {
  return args.forms.flatMap((form) => {
    if (!(form.messageId < args.messageId)) return [];
    const placed = args.replies.filter((reply) => reply.id < args.messageId && shownFormIds(reply.content ?? "").has(form.formId));
    if (placed.length !== 1) return [];
    const shown = placed[0];
    if (args.written.some((message) => message.id > shown.id && message.id < args.messageId)) return [];
    return [{ formId: form.formId, title: form.title, shownAt: String(shown.created_at ?? "") }];
  });
}

export function waitingApplicationFormFact(form: WaitingApplicationForm, timeZone?: string | null) {
  const shown = form.shownAt ? ` since a reply showed it ${formatEventTime(form.shownAt, timeZone)}` : "";
  return `Their application form ${form.formId}${form.title ? ` ("${form.title}")` : ""} has waited unanswered${shown}; this message is the first they wrote after it.`;
}

export async function readWaitingApplicationFormFacts(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  forms: readonly OpenApplicationForm[];
  message: { id: number; role?: string | null; message_type?: string | null } | null | undefined;
  timeZone?: string | null;
}): Promise<string[]> {
  const message = args.message;
  if (!message || message.role !== "user" || !WRITTEN_TYPES.includes(String(message.message_type ?? "chat"))) return [];
  const forms = args.forms.filter((form) => form.messageId < message.id);
  if (!forms.length) return [];
  const since = forms.map((form) => form.createdAt).filter(Boolean).sort()[0] ?? new Date(0).toISOString();
  const scoped = (columns: string) => (args.admin.from as any)("talent_messages").select(columns)
    .eq("user_id", args.userId).eq("conversation_id", args.conversationId)
    .gte("created_at", since).lt("id", message.id);
  const [replies, written] = await Promise.all([
    scoped("id,content,created_at").eq("role", "assistant").eq("message_type", "chat")
      .like("content", "%[[form%").order("id", { ascending: true }).limit(300),
    scoped("id").eq("role", "user").in("message_type", WRITTEN_TYPES).order("id", { ascending: true }).limit(300),
  ]);
  if (replies.error) throw new Error(replies.error.message);
  if (written.error) throw new Error(written.error.message);
  return waitingApplicationForms({ messageId: message.id, forms, replies: replies.data ?? [], written: written.data ?? [] })
    .slice(0, 3)
    .map((form) => waitingApplicationFormFact(form, args.timeZone));
}
