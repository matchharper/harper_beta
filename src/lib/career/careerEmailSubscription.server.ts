import {
  signCareerEmailUnsubscribe,
  verifyCareerEmailUnsubscribe,
} from "@/lib/email/security";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { getTalentSupabaseAdmin, type TalentAdminClient } from "@/lib/talentOnboarding/admin";

/**
 * Whether a talent receives the emails Harper's career agent sends on its own (periodic runs and other background
 * updates, background/delivery.ts; unsubscribeStops). Stopping them leaves the chat in Harper, the results of work the
 * person asked for, replies to the talent's own emails and Harper's group emails (crmBroadcastSubscription.server.ts,
 * a setting of its own) as they are.
 * `talent_setting.career_email_unsubscribed_at` is null while subscribed. The delivery tool reads it before preparing
 * a mail and again right before sending.
 */

/**
 * Whether unsubscribing stops a delivery of this contact scope (opportunity_discovery_run.trigger_payload.contactScope):
 * everything Harper sends on its own (periodic run, check-in, recommendations, matching), but not delegated work, the
 * results of what the person asked Harper to do (their own schedules, follow-ups), as with a stopped account.
 */
export function unsubscribeStops(contactScope: unknown) {
  return contactScope !== "delegated_work";
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function fetchCareerEmailSubscribed(args: {
  admin: TalentAdminClient;
  userId: string;
}) {
  const { data, error } = await args.admin
    .from("talent_setting")
    .select("career_email_unsubscribed_at")
    .eq("user_id", args.userId)
    .maybeSingle();
  if (error) throw new Error(error.message ?? "Failed to load email setting");
  return !data?.career_email_unsubscribed_at;
}

/** Returns false when the talent has no settings row yet. */
export async function setCareerEmailSubscribed(args: {
  admin: TalentAdminClient;
  subscribed: boolean;
  userId: string;
}) {
  const now = new Date().toISOString();
  let query = args.admin
    .from("talent_setting")
    .update({
      career_email_unsubscribed_at: args.subscribed ? null : now,
      updated_at: now,
    })
    .eq("user_id", args.userId);
  // Unsubscribing again keeps the first time it happened.
  if (!args.subscribed) query = query.is("career_email_unsubscribed_at", null);
  const { error } = await query;
  if (error) throw new Error(error.message ?? "Failed to save email setting");

  const { data, error: readError } = await args.admin
    .from("talent_setting")
    .select("user_id")
    .eq("user_id", args.userId)
    .maybeSingle();
  if (readError) {
    throw new Error(readError.message ?? "Failed to save email setting");
  }
  return Boolean(data);
}

/**
 * The recipient's own unsubscribe link: the List-Unsubscribe header (mail apps show it as their unsubscribe button,
 * RFC 8058) and the footer link. Opening it only shows a confirmation; the one-click POST stops the mails.
 */
export function careerEmailUnsubscribeUrl(talentId: string) {
  const url = new URL("/api/email/career-unsubscribe", getConfiguredPublicSiteUrl());
  url.searchParams.set("u", talentId);
  url.searchParams.set("t", signCareerEmailUnsubscribe(talentId));
  return url.href;
}

/** The headers that make mail apps offer one-click unsubscribe (RFC 2369 and RFC 8058). */
export function careerEmailUnsubscribeHeaders(unsubscribeUrl: string) {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/** The unsubscribe link in a career agent email. Idempotent. */
export async function unsubscribeCareerEmailByLink(args: {
  token: string;
  userId: string;
}) {
  const userId = args.userId.trim();
  if (!UUID_PATTERN.test(userId)) return { ok: false as const };
  if (!verifyCareerEmailUnsubscribe(userId, args.token)) {
    return { ok: false as const };
  }
  const found = await setCareerEmailSubscribed({
    admin: getTalentSupabaseAdmin(),
    subscribed: false,
    userId,
  });
  return found ? { ok: true as const } : { ok: false as const };
}
