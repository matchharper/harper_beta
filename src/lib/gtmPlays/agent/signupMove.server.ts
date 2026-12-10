import "server-only";

import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { ASHLEY_NOTE } from "./ashleyAgent";
import { storedOffer } from "./channels";
import type { ConversationStore } from "./conversation";
import { storedEvents } from "./events";
import type { AgentEvent } from "./types";
import { history } from "./conversation.server";
import {
  MAIL_CONVERSATION_PAYLOAD_KEY,
  MOVE_HISTORY_LIMIT,
  copyMailHistory,
  introQuestions,
  mailLocale,
  moveMailConversation,
  sameMailAddress,
  type MailPosting,
  type SignupMoveDeps,
  type SignupNext,
} from "./signupMove";

/** The entry record Harper's prompt reads ("들어온 이유"), shared with /jobs sign-ups (officialJobs/index.ts). */
const ENTRY_EVENT = "official_jobs_signup_intent";
// gtm_* tables and jsonb paths are not in the generated Database types.
type Untyped = { from: (table: string) => any };
const untyped = (admin: TalentAdminClient) => admin as unknown as Untyped;

/** The reply pipeline's ConversationStore.history (conversation.server.ts): every mail with one address, time order. */
function conversationHistory(): ConversationStore["history"] | null {
  return history;
}

export function signupMoveDeps(admin: TalentAdminClient, history: ConversationStore["history"] | null, locale: "ko" | "en"): SignupMoveDeps {
  const db = untyped(admin);
  return {
    async readMail(mailId) {
      const columns = "id,campaign,audience,status,provider_message_id,to_email,postings,agent_person_id,claimed_talent_id";
      let { data, error } = await db.from("gtm_mails").select(`${columns},events`).eq("id", mailId).maybeSingle();
      // Before the 11/23 migration gtm_mails has no events column: the mail is read without it.
      if (error?.code === "42703") ({ data, error } = await db.from("gtm_mails").select(columns).eq("id", mailId).maybeSingle());
      if (error) throw error;
      const row = data as { id: string; campaign: string; audience: string; status: string; provider_message_id: string | null;
        to_email: string | null; postings: MailPosting[] | null; agent_person_id: string | null; claimed_talent_id?: string | null;
        events?: unknown } | null;
      const wentOut = row && (row.status === "sent" || (row.status === "sending" && Boolean(row.provider_message_id?.trim())));
      if (!row || row.campaign !== "agent" || row.audience !== "candidate" || !wentOut || !row.to_email) return null;
      // What the first mail offered (coaching mails go to the chat first, signupLanding): a follow-up carries its person too.
      let offer = storedOffer(null);
      if (row.agent_person_id) {
        const { data: person, error: personError } = await db.from("gtm_agent_people").select("message_kind").eq("id", row.agent_person_id).maybeSingle();
        if (personError) console.error("[gtm-agent] signup offer", row.id, personError);
        offer = storedOffer((person as { message_kind?: string | null } | null)?.message_kind);
      }
      return {
        id: row.id, toEmail: row.to_email, postings: Array.isArray(row.postings) ? row.postings : [], offer, events: storedEvents(row.events),
        claimedBy: row.claimed_talent_id ?? null,
      };
    },
    async readAccount(userId) {
      // From Auth itself, not the request's token: the verified flag must be the real one.
      const { data, error } = await admin.auth.admin.getUserById(userId);
      if (error) throw error;
      return data.user ? { email: data.user.email ?? null, emailConfirmed: Boolean(data.user.email_confirmed_at) } : null;
    },
    history,
    async conversationId(userId, preferred) {
      if (preferred) {
        const { data, error } = await admin.from("talent_conversations").select("id").eq("id", preferred).eq("user_id", userId).maybeSingle();
        if (error) throw error;
        if (data) return String(data.id);
      }
      const { data, error } = await admin.from("talent_conversations").select("id").eq("user_id", userId)
        .order("updated_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      if (data) return String(data.id);
      // A brand-new account: the same row /api/talent/session would create, so onboarding continues on it.
      const now = new Date().toISOString();
      const { data: inserted, error: insertError } = await admin.from("talent_conversations")
        .insert({ user_id: userId, stage: "profile", relief_nudge_sent: false, created_at: now, updated_at: now }).select("id").single();
      if (insertError) throw insertError;
      return String(inserted.id);
    },
    async movedBlocks(userId, address) {
      // By the account's conversations: talent_messages is read by conversation (its index), never by user alone.
      const { data: conversations, error: conversationError } = await admin.from("talent_conversations").select("id").eq("user_id", userId)
        .order("updated_at", { ascending: false }).limit(50);
      if (conversationError) throw conversationError;
      const ids = (conversations ?? []).map((row) => String(row.id));
      if (!ids.length) return [];
      const messages = () => db.from("talent_messages").select("created_at").in("conversation_id", ids);
      const [blocks, routed, redirected] = await Promise.all([
        db.from("talent_messages").select("payload").in("conversation_id", ids)
          .eq("message_type", "system").eq("role", "assistant").eq(`payload->${MAIL_CONVERSATION_PAYLOAD_KEY}->>address`, address).limit(200),
        // Mails the hand-over to Harper of 11/23-11/25 already put in the chat (their mails, then Ashley's mail that
        // said Harper answered): everything up to the latest of them counts as there, like a block moved before keys.
        messages().eq("message_type", "mail").eq("payload->>via", "ashley_inbox").order("created_at", { ascending: false }).limit(1),
        messages().eq("message_type", "system").not("payload->gtmAgentMemberRedirect", "is", null).order("created_at", { ascending: false }).limit(1),
      ]);
      for (const result of [blocks, routed, redirected]) if (result.error) throw result.error;
      const handedOver = [...(routed.data ?? []), ...(redirected.data ?? [])] as Array<{ created_at: string }>;
      return [
        ...((blocks.data ?? []) as Array<{ payload: Record<string, unknown> | null }>).map((row) => row.payload?.[MAIL_CONVERSATION_PAYLOAD_KEY]),
        ...handedOver.map((row) => ({ movedAt: new Date(row.created_at).toISOString() })),
      ];
    },
    async insertBlock(row) {
      const { error } = await db.from("talent_messages").insert({
        conversation_id: row.conversationId, user_id: row.userId, role: "assistant", content: row.content,
        message_type: "system", payload: row.payload,
      });
      if (error) throw error;
    },
    async intentSummaries(userId, source) {
      const { data, error } = await db.from("talent_activity_events").select("summary").eq("talent_id", userId)
        .eq("event_type", ENTRY_EVENT).eq("source", source).limit(20);
      if (error) throw error;
      return ((data ?? []) as Array<{ summary: string | null }>).map((row) => row.summary ?? "");
    },
    async recordIntent(row) {
      const { insertTalentActivityEvent } = await import("@/lib/talentOnboarding/activityEvents");
      await insertTalentActivityEvent({
        admin, userId: row.userId, conversationId: row.conversationId, eventType: ENTRY_EVENT, source: row.source,
        summary: row.summary, changedDomains: ["official_job_intent", "onboarding"], impactLevel: "high",
      });
    },
    async offeredPostings(mailId) {
      const { data, error } = await db.from("gtm_agent_people").select("events").eq("mail_id", mailId).limit(1).maybeSingle();
      if (error) throw error;
      const events = Array.isArray((data as { events?: unknown } | null)?.events) ? (data as { events: AgentEvent[] }).events : [];
      return [...new Set(events.flatMap((event) => (event?.kind === "note" && event.note?.startsWith(ASHLEY_NOTE.searched) && Array.isArray(event.postings)
        ? event.postings.filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url)) : [])))].slice(0, 8);
    },
    async addContent(row) {
      const url = String(row.item.url ?? "");
      const [{ careerContentJobPostingUrl }, { parseCareerJobUrl }, { manageCareerContentSuggestion }] = await Promise.all([
        import("@/lib/career/contentSuggestionsTool"), import("@/lib/career/jobLinkImport"), import("@/lib/career/contentSuggestions.server"),
      ]);
      // As the chat's manage_content_suggestions saves it: a job posting never goes here, and the link is canonical.
      if (careerContentJobPostingUrl(url)) return;
      let canonical: string;
      try {
        canonical = parseCareerJobUrl(url).canonicalUrl;
      } catch {
        return;
      }
      try {
        // harper_offer: the mail offered it and they joined from that mail.
        await manageCareerContentSuggestion({ admin, userId: row.userId }, {
          operation: "add", item: { ...row.item, url: canonical }, origin: "harper_offer", conversationId: row.conversationId,
        });
      } catch (error) {
        // An event that ended meanwhile, or a date the list does not take, is expected: nothing to save.
        const message = String((error as { message?: unknown } | null)?.message ?? error);
        if (!/Event date required|Event already ended|Deadline passed|Invalid content suggestion/.test(message)) throw error;
      }
    },
    async addPosting(userId, url) {
      const { gtmImportablePostingUrl } = await import("../candidateMail.server");
      const importable = gtmImportablePostingUrl(url);
      if (!importable) return;
      const { importCareerJobLink } = await import("@/lib/career/jobLinkImportServer");
      try {
        await importCareerJobLink({ admin, talentId: userId, url: importable, savedStage: null, preserveExistingProgress: true, locale });
      } catch (error) {
        // Closed, blocked or unreadable postings are expected, as in the mail claim.
        const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
        if (!/closed|unavailable|blocked|Test-only|job_details_required/i.test(message)) throw error;
      }
    },
  };
}

/**
 * The sign-up hook (auth bootstrap, onboarding submit, the mail link's claim): records why the person came and moves
 * the mail conversation into Harper when the account is the mail's recipient. Never throws: sign-up must go on.
 */
export async function runGtmSignupMove(args: {
  admin: TalentAdminClient; userId: string; mailId: string; next: SignupNext; locale: "ko" | "en"; conversationId?: string | null;
}) {
  try {
    const deps = signupMoveDeps(args.admin, conversationHistory(), args.locale);
    const moved = await moveMailConversation(deps, args);
    // The mail's own recipient joined: the join is recorded on the pairs whose company was promised "once they join,
    // I'll connect you", and Ashley's tick tells the company (ashleyAgent.ts tellJoinedCompanies; no person needed).
    if (moved.status !== "not_found" && moved.status !== "other_address") {
      const { noteJoinedRelays } = await import("./ashleyHandoff.server");
      await noteJoinedRelays(args.mailId);
    }
    return moved;
  } catch (error) {
    console.error("[gtm-agent] signup move failed", args.mailId, error);
    return null;
  }
}

/**
 * The Harper account of this address: the one account that signed in with it and verified it (sameMailAddress), or
 * else the account that signed up from the link of a mail to it with another address (12/10, claimedMemberOf); null
 * when neither.
 */
export async function verifiedMemberOf(address: string, admin?: TalentAdminClient): Promise<{ userId: string } | null> {
  const email = address.trim().toLowerCase();
  if (!email) return null;
  const client = admin ?? (await import("@/lib/talentOnboarding/admin")).getTalentSupabaseAdmin();
  const { data, error } = await client.from("talent_users").select("user_id")
    .ilike("email", email.replace(/[\\%_]/g, "\\$&")).is("deleted_at", null).limit(2);
  if (error) throw error;
  if ((data ?? []).length === 1) {
    const userId = String(data![0].user_id);
    const account = await signupMoveDeps(client, null, "en").readAccount(userId);
    if (sameMailAddress(account, email)) return { userId };
  }
  return claimedMemberOf(client, email);
}

/**
 * The account that signed up from a link in a mail to this address with another address (Shaun 12/10: the whole
 * conversation goes to it, signupMove.ts moveMailConversation): the newest such claim, while that account is live.
 */
async function claimedMemberOf(client: TalentAdminClient, email: string): Promise<{ userId: string } | null> {
  const { data, error } = await untyped(client).from("gtm_mails").select("claimed_talent_id")
    .ilike("to_email", email.replace(/[\\%_]/g, "\\$&")).eq("campaign", "agent").eq("audience", "candidate")
    .not("claimed_talent_id", "is", null).order("claimed_at", { ascending: false }).limit(1);
  if (error) throw error;
  const userId = String((data as Array<{ claimed_talent_id: string | null }> | null)?.[0]?.claimed_talent_id ?? "");
  if (!userId) return null;
  const { data: live, error: liveError } = await client.from("talent_users").select("user_id").eq("user_id", userId)
    .is("deleted_at", null).maybeSingle();
  if (liveError) throw liveError;
  return live ? { userId } : null;
}

/**
 * After sign-up a member's mails with Ashley stay Ashley's to answer (Shaun 11/25), and the conversation is copied into
 * their Harper chat as it goes: the mails the chat does not hold yet, as one "continued" block (copyMailHistory). The
 * caller passes the member (verifiedMemberOf). Throws on a database error (the next exchange copies what is missing).
 */
export async function copyMailsToHarper(address: string, member: { userId: string }) {
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const admin = getTalentSupabaseAdmin();
  const email = address.trim().toLowerCase();
  const entries = await history(email, { limit: MOVE_HISTORY_LIMIT });
  const locale = mailLocale(entries);
  const deps = signupMoveDeps(admin, async () => entries, locale);
  // Their latest chat, asked only when there is a block to write (an account with no chat gets one only then).
  return copyMailHistory(deps, {
    userId: member.userId, conversation: () => deps.conversationId(member.userId, null), address: email, locale, continued: true,
  });
}

/** Questions the person asked a customer company through Ashley, for that company's 09:00 Slack intro. */
export async function readGtmIntroQuestions(admin: TalentAdminClient, talentIds: readonly string[]) {
  const rows: Array<{ talent_id: string; source: string | null; summary: string | null }> = [];
  // Chunked like the intro's own id filters, so the request URL stays short.
  for (let start = 0; start < talentIds.length; start += 80) {
    const { data, error } = await untyped(admin).from("talent_activity_events").select("talent_id,source,summary")
      .in("talent_id", talentIds.slice(start, start + 80)).eq("event_type", ENTRY_EVENT).like("source", "gtm_agent_mail:%")
      .order("created_at", { ascending: false }).limit(500);
    if (error) throw error;
    rows.push(...((data ?? []) as Array<{ talent_id: string; source: string | null; summary: string | null }>));
  }
  return introQuestions(rows);
}
