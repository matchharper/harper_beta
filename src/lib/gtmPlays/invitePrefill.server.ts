import "server-only";

import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { isInternalDomainEmail } from "@/lib/internalAccess";
import { GTM_INVITE_VALID_MS } from "./invitePage.server";
import { canSeeGtmInvitePrefill, joinNameFromMail, linkedinLinkIn, linkedinProfileUrl, type GtmInvitePrefillMail } from "./invitePrefill";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MISSING = new Set(["42P01", "PGRST205", "42703"]);

type MailRow = GtmInvitePrefillMail & { agent_person_id: string | null; language?: string | null };

/** logs.type of the first account that read a mail's prefill before the mail was claimed. */
const PREFILL_READER_LOG = "gtm_invite_prefill_reader";

/**
 * Whether this viewer is the account that took the mail's link (Shaun 12/10: the first account to take the link keeps
 * it): the account that claimed the mail, or, while it is unclaimed, the first account that read its prefill (the
 * claim comes only when sign-up finishes, so reading alone would let every account that opens a forwarded link read
 * the person's name, LinkedIn and attached résumé). The first reader is written down on their first read.
 */
export async function isGtmInviteLinkTaker(
  db: { from: (name: string) => any },
  args: { mailId: string; viewerId: string; mail: GtmInvitePrefillMail }
): Promise<boolean> {
  if (args.mail.claimed_talent_id) return args.mail.claimed_talent_id === args.viewerId;
  const firstReader = async () => {
    const { data, error } = await db.from("logs").select("user_id")
      .eq("type", PREFILL_READER_LOG).eq("meta_data->>mailId", args.mailId)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(1).maybeSingle();
    if (error) throw error;
    return (data as { user_id: string | null } | null)?.user_id ?? null;
  };
  const first = await firstReader();
  if (first) return first === args.viewerId;
  const { error } = await db.from("logs").insert({ type: PREFILL_READER_LOG, user_id: args.viewerId, meta_data: { mailId: args.mailId } });
  if (error) throw error;
  // Two accounts reading at the same moment both write a row; the earlier one keeps the link.
  return (await firstReader()) === args.viewerId;
}

/**
 * The LinkedIn profile an agent mail (#5) was sent from, for the signed-in person's onboarding (프로필 연결): the
 * profile the agent found the person by (a LinkedIn applicant, an open-to-work profile). #4 mails are gone. Only for a signed-in viewer while the
 * mail is unclaimed or claimed by that viewer (canSeeGtmInvitePrefill); Harper members are already onboarded.
 * And the name Ashley's record has for them, to start /career/join's 이름 step (Shaun 12/10).
 */
export async function readGtmInvitePrefill(args: { mailId: string; viewer: User | null }) {
  const none = { linkedinUrl: null as string | null, name: null as string | null };
  // A Harper team account opening a candidate's link is not the candidate (the claim and the move skip it too).
  if (!args.viewer || !UUID.test(args.mailId) || isInternalDomainEmail(args.viewer.email)) return none;
  const admin = getSupabaseAdmin();
  // gtm_mails is new and not in the generated Database types yet.
  const { data, error } = await (admin as unknown as { from: (name: string) => any }).from("gtm_mails")
    .select("audience,status,provider_message_id,created_at,claimed_talent_id,agent_person_id,language").eq("id", args.mailId).maybeSingle();
  if (error) {
    if (MISSING.has(String(error.code))) return none;
    throw error;
  }
  const mail = data as MailRow | null;
  if (!canSeeGtmInvitePrefill({ viewerId: args.viewer.id, mail, now: Date.now(), validMs: GTM_INVITE_VALID_MS })) return none;
  if (!mail?.agent_person_id || !UUID.test(mail.agent_person_id)) return none;
  if (!(await isGtmInviteLinkTaker(admin as unknown as { from: (name: string) => any }, { mailId: args.mailId, viewerId: args.viewer.id, mail }))) return none;
  const { data: person, error: personError } = await (admin as unknown as { from: (name: string) => any }).from("gtm_agent_people")
    .select("profile_url,contact_url,name").eq("id", mail.agent_person_id).maybeSingle();
  if (personError) {
    if (MISSING.has(String(personError.code))) return none;
    throw personError;
  }
  const row = person as { profile_url: string | null; contact_url: string | null; name: string | null } | null;
  // What Ashley knows about them (their name, what they wrote in a reply) goes to whoever signs up from the mail's link,
  // whatever address they use (Shaun 12/10: the link is the person's own; the 12/9 recipient-only rule is lifted). The
  // first account to take the link keeps it (canSeeGtmInvitePrefill, isGtmInviteLinkTaker).
  const name = joinNameFromMail(row?.name, mail.language === "en" ? "en" : "ko");
  const known = linkedinProfileUrl(row?.profile_url) ?? linkedinProfileUrl(row?.contact_url);
  if (known) return { linkedinUrl: known, name };
  // Or the LinkedIn profile they sent in a reply to Ashley (Shaun 12/9: what they gave by mail is used when they join).
  return {
    linkedinUrl: await linkedinFromReplies(mail.agent_person_id).catch((caught) => {
      console.error("[gtm/invite-prefill] replies not read", caught);
      return null;
    }),
    name,
  };
}

/** The newest LinkedIn profile link in the person's own mails to Ashley (their new text, not the quoted mails). */
async function linkedinFromReplies(personId: string): Promise<string | null> {
  const { data, error } = await (getSupabaseAdmin() as unknown as { from: (name: string) => any }).from("gtm_agent_messages")
    .select("new_text").eq("person_id", personId).eq("direction", "inbound").eq("author", "counterpart")
    .order("occurred_at", { ascending: false }).limit(10);
  if (error) {
    if (MISSING.has(String(error.code))) return null;
    throw error;
  }
  for (const message of (data ?? []) as Array<{ new_text: string | null }>) {
    const found = linkedinLinkIn(message.new_text);
    if (found) return found;
  }
  return null;
}
