/**
 * The person's conversation with Harper, one day at a time (harness 4.6): the original messages a
 * later reply or the nightly review reads when the rolling summary is not enough. Chat, email and
 * call records are all rows of talent_messages; each line keeps its message id so a journal entry
 * or a search receipt (`message:<id>`) can point back to it. Read-only.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { isVisibleSummaryRecentMessage } from "@/lib/talentOnboarding/conversationSummary";
import { formatTalentMessageReferenceForLlm } from "@/lib/career/opportunityFeedbackNote";
import { formatTalentMessageContentForModel } from "@/lib/career/messageForModel";
import { formatDay, formatTime, zonedIso } from "@/lib/career/workspace/paths";

type Row = Record<string, any>;

const MESSAGE_COLUMNS = "id,conversation_id,user_id,role,content,message_type,payload,created_at";
const PAGE = 500;

/** The UTC bounds of a local day: [start, end). */
export function dayBounds(day: string, timeZone: string): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  const start = zonedIso(`${day} 00:00`, timeZone);
  const end = zonedIso(`${next} 00:00`, timeZone);
  // UTC, as the rows store it, so the bounds compare the same way in every reader.
  return start && end ? { start: new Date(start).toISOString(), end: new Date(end).toISOString() } : null;
}

function visible(message: TalentMessageRow) {
  const payload = message.payload && typeof message.payload === "object" && !Array.isArray(message.payload)
    ? message.payload as Row : null;
  if (payload?.hidden === true) return false;
  if (message.message_type === "career_form" && payload?.presentationDeferred === true) return false;
  return isVisibleSummaryRecentMessage(message);
}

/** The person's visible messages in [start, end), oldest first, across their conversations with Harper. */
export async function readConversationMessages(admin: TalentAdminClient, args: { userId: string; start: string; end: string }) {
  const messages: TalentMessageRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await (admin as any).from("talent_messages").select(MESSAGE_COLUMNS)
      .eq("user_id", args.userId).gte("created_at", args.start).lt("created_at", args.end)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    messages.push(...((data ?? []) as TalentMessageRow[]));
    if (!data || data.length < PAGE) break;
  }
  return messages.filter(message => visible(message) && Boolean(messageText(message)));
}

const CHANNELS: Record<string, string> = { mail: "email", call_wrapup: "call" };

function messageText(message: TalentMessageRow) {
  // The day's record holds the full results of a reply that ended unfinished; the history shows a short list.
  return (formatTalentMessageReferenceForLlm(message) || formatTalentMessageContentForModel(message, { unfinishedWork: "full" })).trim();
}

/** One message as a transcript entry: id, time, channel and speaker, then its text. */
export function transcriptEntry(message: TalentMessageRow, timeZone: string) {
  const reference = formatTalentMessageReferenceForLlm(message);
  const speaker = reference ? "Shown to the person" : message.role === "assistant" ? "Harper" : "Person";
  const channel = CHANNELS[message.message_type ?? ""];
  const time = formatTime(message.created_at, timeZone).slice(11);
  const [first, ...rest] = messageText(message).split("\n");
  return [`[message:${message.id} · ${time}${channel ? ` · ${channel}` : ""}] ${speaker}: ${first}`, ...rest.map(line => `  ${line}`)].join("\n");
}

/** A day of the conversation as a file: a heading, then every message of the day in order. */
export function renderConversationDay(day: string, messages: readonly TalentMessageRow[], timeZone: string) {
  if (!messages.length) return `# Conversation on ${day}\nNo messages that day.\n`;
  return [`# Conversation on ${day} (${timeZone})`, `${messages.length} message${messages.length === 1 ? "" : "s"}, oldest first.`, "",
    ...messages.map(message => transcriptEntry(message, timeZone))].join("\n") + "\n";
}

export async function readConversationDay(admin: TalentAdminClient, args: { userId: string; day: string; timeZone: string }) {
  const bounds = dayBounds(args.day, args.timeZone);
  if (!bounds) return null;
  return readConversationMessages(admin, { userId: args.userId, ...bounds });
}

/** Days that have messages, newest first, with how many each holds. Looks back over the latest rows only. */
export async function listConversationDays(admin: TalentAdminClient, args: { userId: string; timeZone: string; lookback?: number }) {
  const rows: TalentMessageRow[] = [];
  const lookback = args.lookback ?? 1500;
  for (let offset = 0; offset < lookback; offset += PAGE) {
    const { data, error } = await (admin as any).from("talent_messages").select(MESSAGE_COLUMNS)
      .eq("user_id", args.userId).order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, Math.min(offset + PAGE, lookback) - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as TalentMessageRow[]));
    if (!data || data.length < PAGE) break;
  }
  const days = new Map<string, { count: number; latest: string }>();
  for (const row of rows) {
    if (!visible(row)) continue;
    const day = formatDay(row.created_at, args.timeZone);
    const entry = days.get(day);
    if (entry) entry.count++;
    else days.set(day, { count: 1, latest: row.created_at });
  }
  return { days: [...days.entries()].map(([day, value]) => ({ day, ...value })), complete: rows.length < lookback };
}
