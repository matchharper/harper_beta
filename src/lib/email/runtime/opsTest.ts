import { asObject, EmailPermanentError, nowIso, type EmailAdmin, type EmailRow } from "./types";

export const OPS_EMAIL_TEST_KIND = "ops_email_test";
export const isOpsEmailTest = (job: EmailRow) =>
  job.kind === OPS_EMAIL_TEST_KIND;

/**
 * A test runs in its own conversation, and every message it writes makes that conversation the newest.
 * Career, mail and scheduled runs open a person's newest conversation, so without this the person's own
 * chat would move into the test (2026-11-26: a test at 06:31 took over the chat for the rest of the day).
 * Touching the newest conversation that no test owns keeps the person where they were.
 */
export async function keepOwnConversationNewest(admin: EmailAdmin, userId: string) {
  const { data: tests, error: testError } = await (admin as any)
    .from("email_reply_jobs").select("conversation_id")
    .eq("talent_id", userId).eq("kind", OPS_EMAIL_TEST_KIND);
  if (testError) throw testError;
  const testIds = [...new Set((tests ?? []).map((row: EmailRow) => row.conversation_id).filter(Boolean))];
  let query = (admin as any).from("talent_conversations").select("id")
    .eq("user_id", userId).order("updated_at", { ascending: false }).limit(1);
  if (testIds.length) query = query.not("id", "in", `(${testIds.join(",")})`);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data?.id) return;
  const { error: touchError } = await (admin as any).from("talent_conversations")
    .update({ updated_at: nowIso() }).eq("id", data.id);
  if (touchError) throw touchError;
}

// Only the authenticated Ops endpoint creates this envelope. Webhook input
// cannot set job.kind or copy arbitrary metadata into a job.
export function opsEmailTestInput(job: EmailRow) {
  if (!isOpsEmailTest(job)) return null;
  const test = asObject(asObject(job.metadata).opsEmailTest);
  const email = asObject(test.email);
  if (
    !test.actorId ||
    !job.talent_id ||
    !job.conversation_id ||
    typeof email.text !== "string" ||
    typeof email.from !== "string"
  )
    throw new EmailPermanentError("Invalid Ops email test envelope");
  return email;
}

// These executors read account/public facts or save owned documents/preparation.
// Other mutations can enqueue company updates, matching or future contact; a
// transport-only dry run cannot prevent those later deliveries.
const ACCOUNT_LOCAL_TOOLS = new Set([
  "read_talent_activity_events",
  "read_recommended_opportunities",
  "get_internal_roles",
  "get_role_context",
  "open_url",
  "list_documents",
  "read_document",
  "read_talent_context",
  "read_company_connections",
  "generate_resume",
  "web_search",
  "search_connected_gmail",
  "manage_career_coaching_activity",
  // Harper's file reads and searches (src/lib/career/harper/tools); its other reads keep the names above.
  "read",
  "search",
]);

export function opsEmailTestToolBlock(
  job: EmailRow,
  name: string,
  input?: Record<string, unknown>
) {
  // The unified writer also exposes visibility/primary/deletion changes that
  // the prior resume-only executor could not perform in an Ops test
  // (public, primary and deleted under Harper's upsert_document).
  const localDocumentWrite =
    name === "upsert_document" &&
    input !== undefined &&
    !["kind", "is_primary", "is_public", "is_deleted", "public", "primary", "deleted"].some(
      (key) => key in input
    );
  if (
    !isOpsEmailTest(job) ||
    ACCOUNT_LOCAL_TOOLS.has(name) ||
    localDocumentWrite
  )
    return null;
  return {
    ok: false,
    error: "ops_email_test_external_effect_disabled",
    reason:
      "This Ops email test can read the account and save real documents and application preparation. Email delivery, company contact, application submission, and changes that can schedule matching or contact are disabled. This action was not executed; do not describe it as attempted or completed.",
  };
}
