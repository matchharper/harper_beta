/**
 * Replies to email Harper sent from the person's Gmail come back to this conversation (redesign README 6.10, "메일 대기").
 * Code registers the wait when an email actually went out, so no model has to remember it (OpenClaw: an intention tied
 * to an event becomes a trigger). It reuses the earlier runtime's thread wait: a current-conversation work waiting on
 * the Gmail thread (manage_career_work), woken by career_record_mail_event_v1 with a mail event for this conversation.
 */
type Row = Record<string, any>;
type Execute = (name: string, input: Record<string, unknown>) => Promise<unknown>;

const IDENTITY_PREFIX = "mail-wait:";
export const REPLIES_WATCHED = "Replies in this email thread come back to this conversation when they arrive.";

const record = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? value as Row : {});
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** After a sent email: wait for replies in its thread. Returns the fact for the tool result, or "" when nothing is watched. */
export async function watchSentThread(args: {
  execute: Execute;
  sent: Row;
  recipients: string[];
  personEmail?: string | null;
  subject?: string | null;
}): Promise<string> {
  const operation = record(args.sent.operation);
  const refs = record(operation.provider_refs);
  const accountId = text(refs.account_id);
  const threadId = text(refs.thread_id);
  if (args.sent.status !== "succeeded" || !accountId || !threadId || !text(operation.id)) return "";
  const own = args.personEmail?.trim().toLowerCase();
  const others = args.recipients.filter(address => address.trim().toLowerCase() !== own);
  if (!others.length) return "";
  let work: Row | undefined;
  try {
    work = record(record(await args.execute("manage_work", {
      action: "start", mode: "current", identity: `${IDENTITY_PREFIX}${accountId}:${threadId}`, target: others.join(", "),
      instruction: `Replies to the email${args.subject ? ` "${args.subject}"` : ""} sent to ${others.join(", ")}.`,
    })).work);
    if (!text(work.id)) return "";
    // A later email in the same thread moves the baseline past it, so only the other side's replies wake the conversation.
    await args.execute("manage_work", {
      action: "wait", work_id: work.id, expected_revision: Number(work.revision),
      waiting_on: { kind: "gmail_thread", account_id: accountId, thread_id: threadId, operation_ids: [operation.id] },
    });
    return REPLIES_WATCHED;
  } catch (error) {
    console.warn("[career-mail] Replies to a sent email are not watched", { error: error instanceof Error ? error.message : String(error) });
    if (work && text(work.id) && work.status === "running") await closeWait(args.execute, work);
    return "";
  }
}

/**
 * A reply woke the conversation and left its thread wait ready. Before this turn ends, the wait goes back to waiting,
 * so later replies still come and the finished turn does not reopen the same work. A wait that can't resume is closed.
 */
export async function rearmMailWaits(args: { admin: unknown; userId: string; conversationId: string; execute: Execute }) {
  const { data, error } = await ((args.admin as { from: (table: string) => any }).from("talent_external_operations"))
    .select("id,revision,status,request,idempotency_key")
    .eq("user_id", args.userId).eq("conversation_id", args.conversationId).eq("kind", "delegated_work").eq("status", "ready")
    .like("idempotency_key", `${IDENTITY_PREFIX}%`);
  if (error) throw error;
  for (const work of (data ?? []) as Row[]) {
    const waiting = record(record(work.request).waiting_on);
    if (record(work.request).execution_route !== "origin" || waiting.kind !== "gmail_thread") continue;
    try {
      await args.execute("manage_work", {
        action: "wait", work_id: work.id, expected_revision: Number(work.revision),
        waiting_on: { kind: "gmail_thread", account_id: waiting.account_id, thread_id: waiting.thread_id },
      });
    } catch (cause) {
      console.warn("[career-mail] A replied thread is no longer watched", { workId: work.id, error: cause instanceof Error ? cause.message : String(cause) });
      await closeWait(args.execute, work);
    }
  }
}

async function closeWait(execute: Execute, work: Row) {
  await execute("manage_work", { action: "finish", work_id: work.id, expected_revision: Number(work.revision), note: "Replies in this thread are no longer watched." })
    .catch(error => console.warn("[career-mail] Thread wait not closed", { workId: work.id, error: String(error) }));
}
