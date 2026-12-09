import "server-only";

import type { User } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { GTM_INVITE_VALID_MS } from "./invitePage.server";
import { canSeeGtmInvitePrefill, linkedinLinkIn, linkedinProfileUrl, type GtmInvitePrefillMail } from "./invitePrefill";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MISSING = new Set(["42P01", "PGRST205", "42703"]);

type MailRow = GtmInvitePrefillMail & { agent_person_id: string | null; to_email?: string | null };

/** The viewer signed in with the address the mail went to, and that address is verified. */
function viewerIsRecipient(viewer: User, toEmail: string | null | undefined): boolean {
  const to = String(toEmail ?? "").trim().toLowerCase();
  return Boolean(to && viewer.email_confirmed_at && String(viewer.email ?? "").trim().toLowerCase() === to);
}

/**
 * The LinkedIn profile an agent mail (#5) was sent from, for the signed-in person's onboarding (프로필 연결): the
 * profile the agent found the person by (a LinkedIn applicant, an open-to-work profile). #4 mails are gone. Only for a signed-in viewer while the
 * mail is unclaimed or claimed by that viewer (canSeeGtmInvitePrefill); Harper members are already onboarded.
 */
export async function readGtmInvitePrefill(args: { mailId: string; viewer: User | null }) {
  const none = { linkedinUrl: null as string | null };
  if (!args.viewer || !UUID.test(args.mailId)) return none;
  const admin = getSupabaseAdmin();
  // gtm_mails is new and not in the generated Database types yet.
  const { data, error } = await (admin as unknown as { from: (name: string) => any }).from("gtm_mails")
    .select("audience,status,provider_message_id,created_at,claimed_talent_id,agent_person_id,to_email").eq("id", args.mailId).maybeSingle();
  if (error) {
    if (MISSING.has(String(error.code))) return none;
    throw error;
  }
  const mail = data as MailRow | null;
  if (!canSeeGtmInvitePrefill({ viewerId: args.viewer.id, mail, now: Date.now(), validMs: GTM_INVITE_VALID_MS })) return none;
  if (mail?.agent_person_id && UUID.test(mail.agent_person_id)) {
    const { data: person, error: personError } = await (admin as unknown as { from: (name: string) => any }).from("gtm_agent_people")
      .select("profile_url,contact_url").eq("id", mail.agent_person_id).maybeSingle();
    if (personError) {
      if (MISSING.has(String(personError.code))) return none;
      throw personError;
    }
    const row = person as { profile_url: string | null; contact_url: string | null } | null;
    const known = linkedinProfileUrl(row?.profile_url) ?? linkedinProfileUrl(row?.contact_url);
    if (known) return { linkedinUrl: known };
    // Or the LinkedIn profile they sent in a reply to Ashley (Shaun 12/9: what they gave by mail is used when they join),
    // only for the mail's own recipient (12/9 review: a forwarded link must not show what they wrote in a reply).
    if (!viewerIsRecipient(args.viewer, mail.to_email)) return none;
    return { linkedinUrl: await linkedinFromReplies(mail.agent_person_id).catch((caught) => {
      console.error("[gtm/invite-prefill] replies not read", caught);
      return null;
    }) };
  }
  return none;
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
