import { randomUUID } from "node:crypto";
import {
  signCareerEmailUnsubscribe,
  verifyCareerEmailUnsubscribe,
} from "@/lib/email/security";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { getTalentSupabaseAdmin, type TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readPeriodicContact, setPeriodicContact } from "./schedules/server";

/**
 * The emails Harper's career agent sends on its own come from its default periodic run, so the unsubscribe link
 * pauses that run (2026-12-17). The chat, the results of work the person asked for, replies to their own emails and
 * Harper's group emails (crmBroadcastSubscription.server.ts, a setting of its own) stay as they are.
 */

/**
 * Whether a paused periodic run stops a delivery of this contact scope (opportunity_discovery_run.trigger_payload.contactScope):
 * everything Harper sends on its own (periodic run, check-in, recommendations, matching), but not delegated work, the
 * results of what the person asked Harper to do (their own schedules, follow-ups).
 */
export function unsubscribeStops(contactScope: unknown) {
  return contactScope !== "delegated_work";
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether Harper may email them on its own: its default periodic run is on. */
export async function fetchCareerEmailSubscribed(args: {
  admin: TalentAdminClient;
  userId: string;
}) {
  return (await readPeriodicContact(args.admin, args.userId)).on;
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

/**
 * The language the person set, for the unsubscribe page; read only for a valid link. Null when the link is not valid
 * or they set none, so the page goes by the browser's language.
 */
export async function careerUnsubscribeLocale(args: { token: string; userId: string }) {
  const userId = args.userId.trim();
  if (!UUID_PATTERN.test(userId) || !verifyCareerEmailUnsubscribe(userId, args.token)) return null;
  const { data, error } = await (getTalentSupabaseAdmin().from as any)("talent_setting")
    .select("setting_locale,preferred_locale").eq("user_id", userId).maybeSingle();
  const locale = String(data?.setting_locale ?? data?.preferred_locale ?? "").toLowerCase();
  if (error || !locale) return null;
  return locale.startsWith("ko") ? "ko" : "en";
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
  const run = await setPeriodicContact({
    admin: getTalentSupabaseAdmin(),
    userId,
    on: false,
    requestId: `email-unsubscribe:${randomUUID()}`,
    actor: "user",
    reason: "email unsubscribe",
  });
  return run ? { ok: true as const } : { ok: false as const };
}
