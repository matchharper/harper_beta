import { enqueueCareerAgentReply, type CareerAgentReplyJob } from "@/lib/career/agentReplyQueue";
import { ownsCareerExecution } from "@/lib/career/executionEnvironment";
import { extractPostingRoleIdsFromText, roleIdFromLink } from "@/lib/career/postingLinks";
import { isCareerTurnStopped } from "@/lib/career/turnCancellation";
import { careerEmailChoiceHref } from "@/lib/email/choiceLinks";
import { normalizeEmailAddress } from "@/lib/email/parse";
import { renderReplyEmail } from "@/lib/email/runtime/format";
import { emailLocale, ensureReplyAlias, recordEmailAudit } from "@/lib/email/runtime/store";
import { EmailPermanentError } from "@/lib/email/runtime/types";
import { getDefaultResendFromEmail, sendResendEmail } from "@/lib/email/send";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { isTestTalentAccount } from "@/lib/testAccounts";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { changeCareerReplyRequest, readCareerReplyInvocation, type CareerReplyEmailOwner } from "./replyEmailChoice";

/** They asked for this email, so it goes out whenever the finished answer is still unseen after this long.
 * No model decides whether to send it. */
export const CAREER_COMPLETION_EMAIL_DELAY_SECONDS = 30;
/** The provider remembers an idempotency key for a day; older replies are not retried. */
const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAIL_TYPE = "career_reply_completion";
const COPY = {
  ko: { subject: "요청하신 작업이 끝났어요", open: "Harper에서 보기" },
  en: { subject: "I've finished what you asked for", open: "Open in Harper" },
};

type Publish = (job: CareerAgentReplyJob, options: { delaySeconds?: number }) => Promise<unknown>;
export type CareerCompletionEmailDeps = {
  send: typeof sendResendEmail;
  replyAlias: typeof ensureReplyAlias;
  isTestAccount: typeof isTestTalentAccount;
};
const DEPS: CareerCompletionEmailDeps = { send: sendResendEmail, replyAlias: ensureReplyAlias, isTestAccount: isTestTalentAccount };

const waiting = (invocation: { status: string; request: Record<string, unknown> }) =>
  invocation.status === "completed" && invocation.request.completionEmail === true &&
  !invocation.request.completionEmailSettled && ownsCareerExecution(invocation.request.execution_environment);

const job = (userId: string, conversationId: string, invocationId: string, checkpointKey: string): CareerAgentReplyJob => ({
  userId, conversationId, replyId: `completion-email:${invocationId}`, completionEmailFor: invocationId, checkpointKey,
});

/** Asks for the check 30 seconds after the reply finished, or after the switch was turned on for a finished reply.
 * Never fails its caller: the minute scan sends whatever was not scheduled. */
export async function scheduleCareerCompletionEmail(
  owner: CareerReplyEmailOwner, invocationId: string, trigger: "completed" | "switched_on",
  publish: Publish = enqueueCareerAgentReply,
) {
  try {
    const invocation = await readCareerReplyInvocation(owner, invocationId);
    if (!invocation || !waiting(invocation)) return false;
    await publish(job(owner.userId, invocation.conversationId, invocationId, trigger),
      { delaySeconds: CAREER_COMPLETION_EMAIL_DELAY_SECONDS });
    return true;
  } catch (error) {
    console.warn("[career-completion-email] not scheduled", { invocationId, error: String((error as Error)?.message ?? error) });
    return false;
  }
}

/** Posting cards are chat UI; in an email each becomes a link named after the role. The company is named as the chat
 * card names it: by its real name, which a signed-up candidate sees, not the alias its postings may carry outside. */
async function namePostingLinks(admin: TalentAdminClient, markdown: string) {
  const roleIds = extractPostingRoleIdsFromText(markdown);
  if (!roleIds.length) return markdown;
  const { data, error } = await (admin.from as any)("company_roles")
    .select("role_id,name,company_workspace:company_workspace(company_name,published_name)").in("role_id", roleIds);
  if (error) throw error;
  const labels = new Map<string, string>((data ?? []).map((role: any) => [
    String(role.role_id).toLowerCase(),
    [role.company_workspace?.company_name || role.company_workspace?.published_name, role.name].filter(Boolean).join(" · ")
      .replace(/[[\]]/g, ""),
  ]));
  return markdown.replace(/\[posting\]\(([^)\s]+)\)/gi, (link, id: string) => {
    const label = labels.get(roleIdFromLink(id).toLowerCase());
    return label ? `[${label}](${id})` : link;
  });
}

export async function sendCareerCompletionEmail(
  owner: CareerReplyEmailOwner, invocationId: string, deps: CareerCompletionEmailDeps = DEPS,
) {
  const { admin, userId } = owner;
  const invocation = await readCareerReplyInvocation(owner, invocationId);
  if (!invocation || !waiting(invocation)) return;
  const { conversationId, request } = invocation;
  const settle = async (outcome: "sent" | "seen" | "stopped" | "no_reply" | "unavailable") => {
    await changeCareerReplyRequest(owner, invocationId, current => ({ ...current, completionEmailSettled: outcome }));
  };
  const reply = await (admin.from as any)("talent_messages").select("id,content")
    .eq("user_id", userId).eq("conversation_id", conversationId).eq("role", "assistant").eq("message_type", "chat")
    .eq("payload->>careerTextReplyId", `invocation:${invocationId}`).order("id", { ascending: false }).limit(1).maybeSingle();
  if (reply.error) throw reply.error;
  if (!reply.data) return settle("no_reply");
  const source = await (admin.from as any)("talent_messages").select("payload")
    .eq("user_id", userId).eq("id", Number(request.source_message_id)).maybeSingle();
  if (source.error) throw source.error;
  if (isCareerTurnStopped(source.data?.payload)) return settle("stopped");
  const seen = await (admin.from as any)("career_conversation_seen").select("message_id")
    .eq("user_id", userId).eq("conversation_id", conversationId).maybeSingle();
  if (seen.error) throw seen.error;
  if (Number(seen.data?.message_id ?? 0) >= Number(reply.data.id)) return settle("seen");
  const talent = await (admin.from as any)("talent_users").select("email,deleted_at").eq("user_id", userId).maybeSingle();
  if (talent.error) throw talent.error;
  const to = normalizeEmailAddress(talent.data?.email);
  if (!to || talent.data?.deleted_at || await deps.isTestAccount(userId)) return settle("unavailable");
  const setting = await (admin.from as any)("talent_setting").select("setting_locale,preferred_locale")
    .eq("user_id", userId).maybeSingle();
  if (setting.error) throw setting.error;
  const locale = emailLocale(setting.data);
  const copy = COPY[locale];
  // Saved before sending: a retry must post the same email under the same provider key.
  let replyTo = request.completionEmailReplyTo as string | undefined;
  if (!replyTo) {
    const alias = await deps.replyAlias(admin, userId, conversationId);
    const saved = await changeCareerReplyRequest(owner, invocationId,
      current => ({ ...current, completionEmailReplyTo: current.completionEmailReplyTo ?? alias }));
    if (!saved) return;
    replyTo = saved.request.completionEmailReplyTo as string;
  }
  const answer = await namePostingLinks(admin, String(reply.data.content ?? "").trim());
  const body = [answer, `[${copy.open}](${getConfiguredPublicSiteUrl()}/career/chat)`].filter(Boolean).join("\n\n");
  const from = getDefaultResendFromEmail();
  let resendEmailId: string | undefined;
  try {
    const sent = await deps.send({
      from, to, replyTo, subject: copy.subject,
      ...renderReplyEmail(body, {
        footer: locale,
        choiceHref: careerEmailChoiceHref({ talentId: userId, recipient: to, replyTo, subject: copy.subject }),
      }),
      idempotencyKey: `career-completion/${invocationId}`,
      mailKind: "career-unseen",
      signal: AbortSignal.timeout(60_000),
    });
    resendEmailId = sent.id;
  } catch (error) {
    if (error instanceof EmailPermanentError) return settle("unavailable");
    throw error;
  }
  if (!resendEmailId) throw new Error("Email provider returned no receipt");
  // Harper reads what it sent, so a reply to this email is answered in context.
  await recordEmailAudit(admin, {
    id: invocationId, talent_id: userId, talent_message_id: reply.data.id, direction: "outbound", mail_type: MAIL_TYPE,
    status: "sent", from_email: from, to_email: to, subject: copy.subject, body_text: body,
    metadata: { replyTo, resendEmailId },
  });
  await settle("sent");
}

/** The minute scan: finished replies whose email was asked for and not yet settled (a lost or failed queue job). */
export async function recoverCareerCompletionEmails(
  admin: TalentAdminClient, publish: Publish = enqueueCareerAgentReply, now = Date.now(),
) {
  const { data, error } = await (admin.from as any)("talent_external_operations")
    .select("id,user_id,conversation_id,status,request")
    .eq("kind", "career_invocation").eq("status", "completed")
    .eq("request->>completionEmail", "true").is("request->>completionEmailSettled", null)
    // Leave the scheduled check its turn first.
    .lt("updated_at", new Date(now - 2 * 60_000).toISOString())
    .gt("updated_at", new Date(now - RECOVERY_WINDOW_MS).toISOString())
    .order("updated_at").limit(50);
  if (error) throw error;
  const due = (data ?? []).filter((row: any) => waiting(row));
  const results = await Promise.allSettled(due.map((row: any) => publish(
    job(row.user_id, row.conversation_id, row.id, `recovery:${Math.floor(now / 300_000)}`), {})));
  return { due: due.length, deferred: results.filter(result => result.status === "rejected").length };
}
