/**
 * Acting in the person's name (redesign README 6.8 1; Poke: draft → show → approve → execute; OpenClaw: the harness
 * stops it at execution, not a prompt sentence).
 *
 * Every run sees the same tools, so Harper always knows what it could do and can offer it on its own. What a run may
 * carry out without asking is decided here, from facts the server holds, when the call is made:
 * - a message of theirs stands behind the turn (their chat or email, work they handed over, a schedule they asked
 *   for): Harper acts within it, as the main prompt describes;
 * - otherwise (Harper's own periodic run, a daily check, a company's or a mailbox's event) it continues what they
 *   already started (a reply in an introduction or in an email thread their account wrote in, a submission already
 *   under way) but doesn't start something new in their name. It prepares that and brings it to them; their answer
 *   is a turn with them, where it is carried out as approved.
 */
import type { HarperToolContext } from "./registry";
import { UUID, owner, readRows, strings, table, text, type Row } from "./shared";

/** A message of theirs behind this turn: their chat or email, work they handed over, or a schedule they asked for. */
export async function personBehindTurn(context: HarperToolContext): Promise<boolean> {
  if (Number(context.userMessageId) > 0 || context.memberPresent) return true;
  const runId = context.backgroundInvocation?.runId;
  if (!runId) return false;
  const [run] = await readRows(table(context, "opportunity_discovery_run").select("trigger_payload").eq("id", String(runId)).limit(1));
  const events: Row[] = Array.isArray(run?.trigger_payload?.sourceEvents) ? run.trigger_payload.sourceEvents : [];
  const scheduleIds = [...new Set(events.filter(event => event?.sourceKind === "schedule" && event.sourceId).map(event => String(event.sourceId)))];
  if (!scheduleIds.length) return false;
  const schedules = await readRows(table(context, "talent_agent_schedules").select("source_message_id")
    .eq("talent_id", owner(context).userId).in("id", scheduleIds));
  return schedules.some(row => Number(row.source_message_id) > 0);
}

/** A browser that already submitted for them in execute mode: a later run on it continues that approved submission. */
async function submissionUnderway(context: HarperToolContext, session: string | undefined) {
  if (!session || !UUID.test(session)) return false;
  const { userId } = owner(context);
  const operations = table(context, "talent_external_operations");
  const [run] = await readRows(operations.select("parent_id").eq("user_id", userId).eq("kind", "browser_run").eq("id", session).limit(1));
  const sessionId = run?.parent_id ? String(run.parent_id) : session;
  const runs = await readRows(table(context, "talent_external_operations").select("id,request")
    .eq("user_id", userId).eq("kind", "browser_run").eq("parent_id", sessionId).limit(50));
  return runs.some(row => row.request?.mode === "execute");
}

/** What this call would newly commit them to, or null when it prepares, reads, or continues what they started. */
export async function newCommitment(name: string, args: Row, context: HarperToolContext): Promise<string | null> {
  if (name === "browser" && text(args.action) === "run" && (args.submit === true || text(args.mode) === "execute"))
    return await submissionUnderway(context, text(args.session)) ? null : "Submitting an application";
  if (name === "contact_company") {
    if (args.introduce === true || strings(args.materials).length) return "Introducing them to a company";
    const to = text(args.to);
    const [message] = to && UUID.test(to) ? await readRows(table(context, "agent_contact_messages").select("id").eq("id", to).limit(1)) : [];
    return message ? null : "Writing to a company for them";
  }
  if (name === "send_as_user") {
    if (text(args.kind) === "calendar") return "Sending a calendar invitation from their calendar";
    if (text(args.kind) === "email" && !text(args.reply_to)) return "Sending a new email from their Gmail";
  }
  return null;
}

/** An email reply continues their correspondence only in a thread their account already wrote in. */
export async function replyContinuesTheirThread(context: HarperToolContext, replyTo: { kind: "email_message"; id: string }) {
  const { readEmailMessage } = await import("@/lib/career/emailWriting/message");
  const { readOwnedThread } = await import("@/lib/career/emailWriting/thread");
  const scope = owner(context);
  const message = await readEmailMessage(scope, replyTo);
  if (!message.threadId) return false;
  const thread = await readOwnedThread(scope, { accountId: message.accountId, generation: message.generation ?? "", threadId: message.threadId });
  return thread.some(item => (item.labelIds ?? []).includes("SENT"));
}

export function needsTheirDecision(what: string) {
  return `Not done: ${what} acts in their name, and no message of theirs stands behind this run. Get it ready and bring it to them with message (what you would send or submit, and why), so approving takes one answer. Their answer comes back as a turn with them, where you carry it out as they approved it.`;
}
