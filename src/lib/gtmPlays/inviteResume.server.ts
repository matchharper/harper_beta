import "server-only";

import type { User } from "@supabase/supabase-js";
import {
  GMAIL_READONLY_SCOPE, getGmailAttachment, getGmailMessage, gmailAttachmentParts, isGmailNotFoundError,
  type GmailAttachmentPart,
} from "@/lib/contentsEngine/gmail";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { isInternalDomainEmail } from "@/lib/internalAccess";
import { GTM_INVITE_VALID_MS } from "./invitePage.server";
import { canSeeGtmInvitePrefill, type GtmInvitePrefillMail } from "./invitePrefill";
import { isGtmInviteLinkTaker } from "./invitePrefill.server";
import { INVITE_RESUME_MAX_BYTES, resumeAttachmentOf, resumeContentType, safeAttachmentName } from "./inviteResume";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MISSING = new Set(["42P01", "PGRST205", "42703"]);
/** Their newest mails to Ashley that are looked at for an attached résumé. */
const MESSAGES_READ = 10;

type Untyped = { from: (name: string) => any };
type MailRow = GtmInvitePrefillMail & { agent_person_id: string | null; from_email: string | null };
export type GtmInviteResume = { fileName: string; mimeType: string; bytes: Buffer };

/**
 * The résumé attached to the newest of the person's replies to Ashley that has one, read from the mailbox the reply
 * landed in, for the signed-in account that took the mail's link (the same rule as the LinkedIn prefill,
 * canSeeGtmInvitePrefill and isGtmInviteLinkTaker); null when there is none or Gmail can't be read. Ashley never opens it: only the account's
 * own join reads it, and their 자료 upload stores and reads it as any résumé.
 */
export async function readGtmInviteResume(args: { mailId: string; viewer: User | null; signal?: AbortSignal }): Promise<GtmInviteResume | null> {
  // A Harper team account opening a candidate's link is not the candidate (the claim and the move skip it too).
  if (!args.viewer || !UUID.test(args.mailId) || isInternalDomainEmail(args.viewer.email)) return null;
  const db = getSupabaseAdmin() as unknown as Untyped;
  const { data, error } = await db.from("gtm_mails")
    .select("audience,status,provider_message_id,created_at,claimed_talent_id,agent_person_id,from_email").eq("id", args.mailId).maybeSingle();
  if (error) {
    if (MISSING.has(String(error.code))) return null;
    throw error;
  }
  const mail = data as MailRow | null;
  if (!canSeeGtmInvitePrefill({ viewerId: args.viewer.id, mail, now: Date.now(), validMs: GTM_INVITE_VALID_MS })) return null;
  if (!mail?.agent_person_id || !UUID.test(mail.agent_person_id)) return null;
  if (!(await isGtmInviteLinkTaker(db, { mailId: args.mailId, viewerId: args.viewer.id, mail }))) return null;
  const { data: messages, error: messagesError } = await db.from("gtm_agent_messages")
    .select("gmail_message_id,root_mail_id").eq("person_id", mail.agent_person_id).eq("direction", "inbound").eq("author", "counterpart")
    .not("gmail_message_id", "is", null).order("occurred_at", { ascending: false }).limit(MESSAGES_READ);
  if (messagesError) {
    if (MISSING.has(String(messagesError.code))) return null;
    throw messagesError;
  }
  const rows = (messages ?? []) as Array<{ gmail_message_id: string; root_mail_id: string | null }>;
  if (!rows.length) return null;
  const mailboxes = await mailboxesFor(db, mail.from_email, rows);
  for (const row of rows) {
    const found = await attachedResume(row.gmail_message_id, mailboxes, args.signal);
    if (found) return found;
  }
  return null;
}

/** Where their replies land: the mailboxes the agent's mails went from (Reply-To is the sender), the link's first. */
async function mailboxesFor(db: Untyped, linkSender: string | null, rows: ReadonlyArray<{ root_mail_id: string | null }>) {
  const roots = [...new Set(rows.map((row) => row.root_mail_id).filter((id): id is string => Boolean(id && UUID.test(id))))];
  const senders: string[] = [];
  if (roots.length) {
    const { data, error } = await db.from("gtm_mails").select("from_email").in("id", roots);
    if (error && !MISSING.has(String(error.code))) throw error;
    for (const row of (data ?? []) as Array<{ from_email: string | null }>) if (row.from_email) senders.push(row.from_email);
  }
  const { data: boxes, error: boxError } = await db.from("gtm_agent_mailboxes").select("email");
  if (boxError && !MISSING.has(String(boxError.code))) throw boxError;
  const known = ((boxes ?? []) as Array<{ email: string | null }>).map((row) => row.email ?? "");
  return [...new Set([linkSender ?? "", ...senders, ...known].map((email) => email.trim().toLowerCase()).filter(Boolean))];
}

/** The résumé file of one Gmail message, from whichever of the mailboxes holds it. */
async function attachedResume(messageId: string, mailboxes: readonly string[], signal?: AbortSignal): Promise<GtmInviteResume | null> {
  for (const mailbox of mailboxes) {
    const access = { mailbox, scopes: [GMAIL_READONLY_SCOPE], signal };
    let parts: GmailAttachmentPart[];
    try {
      parts = gmailAttachmentParts(await getGmailMessage(messageId, access));
    } catch (error) {
      if (isGmailNotFoundError(error)) continue;
      console.error("[gtm/invite-resume] message not read", mailbox, error);
      continue;
    }
    const file = resumeAttachmentOf(parts, INVITE_RESUME_MAX_BYTES);
    if (!file) return null;
    const bytes = await getGmailAttachment(messageId, file.attachmentId, access);
    if (!bytes.length || bytes.length > INVITE_RESUME_MAX_BYTES) return null;
    const fileName = safeAttachmentName(file.fileName);
    return { fileName, mimeType: resumeContentType(fileName), bytes };
  }
  return null;
}
