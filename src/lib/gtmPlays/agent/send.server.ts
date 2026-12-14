import "server-only";

import { randomUUID } from "node:crypto";
import { gmailFeedbackIdHeaders } from "@/lib/email/feedbackId";
import { gmailSenderDomains } from "@/lib/contentsEngine/gmail";
import { sendResendEmail } from "@/lib/email/send";
import { externalEmailHash } from "@/lib/org/agent/externalInvite.server";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { GtmWritesOffError, gtmWritesEnabled } from "../constants";
import { gtmRead } from "../db.server";
import { gtmMailsTable, gtmUnsubscribeToken, type GtmPostingSnapshot } from "../mailSend.server";
import { agentMailLinkUrls } from "./linkHost";
import { kstDayWindow } from "../sendLimit";
import { GTM_SENDER_DOMAIN, gtmFromHeader, gtmMailLinkOrigin } from "../shared";
import { threadHeaders } from "./followup";
import { agentGmailMessageId } from "./gmailMime";
import { agentSenderProblem } from "./mailRules";
import { RECENT_CONTACT_DAYS } from "./people";
import { capsPerMailbox, senderProvider } from "./senders";
import { buildSenderPlan, firstMailSenders, type SenderPlan } from "./senders.server";
import { sendThroughGmail } from "./senderSend.server";
import { AgentSendError, classifySendError } from "./sendErrors";
import { SEND_CALL_TIMEOUT_MS } from "./tickRules";
import type { AgentOfferEvent, AgentPerson, AgentPosting, AgentSettings } from "./types";

/**
 * #5: one agent mail (campaign 'agent') through Resend from the first-contact sender on /ops #5. The same safety as
 * #4 mails, per person instead of per posting:
 * - never to an address on Harper's shared opt-out / bounce / complaint list;
 * - never to an address any GTM candidate mail (#4 or #5) went to in the last 30 days, except this person's own
 *   follow-up;
 * - with a list of mailboxes, at most each mailbox's own daily max (agent/senders.ts: its mails of the Korea-time day,
 *   candidates and companies; mails to matchharper.com are tests and not counted), and nothing else caps the day;
 *   without one (the older single sender), at most `dailyMailCap` candidate mails (first mails and follow-ups
 *   together) a day, and company mails up to the same number apart (agent/companyMail.server.ts; Shaun 11/22).
 * Whether the address may be mailed at all (personal mailbox) and the sending hours are the run's checks.
 * A job-page request's first mail (`requested`, agent/request.server.ts; decided 11/24) skips the 30-day rule and the
 * daily cap, since the person asked for it; the opt-out list still stops it, and it counts toward the day's total.
 * The log row is written before the provider call (a second worker finds it); its id goes into the mail's links.
 * A provider call that fails throws AgentSendError (agent/sendErrors.ts): the row is failed when the provider
 * refused it, and stays "sending" when the outcome is unknown (a timeout, a server error), for the next tick to ask
 * again with the same idempotency key (resendAgentMail): a mail that did go out is then recorded as sent, once.
 * The mailbox (12/2, agent/senders.ts): a first mail goes from the tick's pick, a follow-up from its first mail's
 * mailbox; a mailbox on a Gmail sending domain sends through the Gmail API (agent/senderSend.server.ts: a stuck one is
 * looked up in the mailbox before it is sent again), any other through Resend as before.
 */

export type AgentSendResult =
  /** subject: what the mail went with (a first mail's picked subject can differ from the draft's, F 12/14). */
  | { status: "sent"; mailId: string; sentAt: string; subject: string }
  | { status: "blocked"; mailId: string | null; reason: string };

const DAY_MS = 86_400_000;

function isHarperAddress(email: string) {
  return email.endsWith(`@${GTM_SENDER_DOMAIN}`);
}

/**
 * Agent mails of one audience counted against today's cap: sending or sent, not to matchharper.com, Korea-time today.
 * candidate: first mails and follow-ups (one cap); company: company mails (their own cap of the same number).
 */
export async function countAgentMailsToday(now = new Date(), audience: "candidate" | "company" = "candidate"): Promise<number> {
  const day = kstDayWindow(now);
  const { count, error } = await gtmMailsTable(getSupabaseAdmin()).select("id", { count: "exact", head: true })
    .eq("campaign", "agent").eq("audience", audience).in("status", ["sending", "sent"])
    .gte("created_at", day.start).lt("created_at", day.end)
    .not("to_email", "like", `%@${GTM_SENDER_DOMAIN}`);
  if (error) throw error;
  return Number(count ?? 0);
}

/** The posting the mail's Harper page and claim read first: a Harper Role (customer or GTM) if the mail has one. */
function primaryPosting(postings: readonly AgentPosting[]) {
  return postings.find((posting) => posting.kind !== "external" && posting.roleId) ?? postings[0] ?? null;
}

/** The gtm_mails facts of one agent mail. */
function mailFacts(person: { id: string; language: "ko" | "en" | null }, postings: AgentPosting[], events: readonly AgentOfferEvent[] = []) {
  const primary = primaryPosting(postings);
  const snapshot: GtmPostingSnapshot | null = primary
    ? { title: primary.title, companyName: primary.companyName, location: primary.location, description: primary.why, url: primary.url }
    : null;
  return {
    campaign: "agent", audience: "candidate",
    company_name: primary?.companyName ?? null, company_workspace_id: null,
    role_id: primary?.kind !== "external" ? primary?.roleId ?? null : null,
    posting_url: primary?.url ?? null,
    talent_ids: [], language: person.language ?? "ko",
    posting: snapshot, postings, agent_person_id: person.id,
    // A general mail's events (its link page shows them); only when there are any, so a posting mail's row is as before.
    ...(events.length ? { events } : {}),
  };
}

/**
 * What a logged mail sends: built from the row alone (a follow-up also from its first mail's Message-ID, set once), so
 * a retry sends exactly the same request (idempotency).
 */
type AgentMailPayload = {
  id: string; to: string; subject: string; html: string; text: string; fromName: string; fromEmail: string;
  /** A follow-up's In-Reply-To / References: it threads under the first mail in the recipient's app (followup.ts). */
  thread?: Record<string, string>;
};

/**
 * Each person's first mail and its RFC Message-ID (filled from Resend by replies.server.ts), when known: what a
 * follow-up answers.
 */
async function firstMailMessageIds(personIds: readonly string[]): Promise<Map<string, { mailId: string; rfcMessageId: string }>> {
  const ids = [...new Set(personIds)].filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await gtmRead((sql) => sql<Array<{ person_id: string; mail_id: string; rfc_message_id: string }>>`
    select p.id::text as person_id, f.id::text as mail_id, f.rfc_message_id
    from public.gtm_agent_people p join public.gtm_mails f on f.id = p.mail_id
    where p.id = any(${ids}::uuid[]) and coalesce(f.rfc_message_id, '') <> ''
  `);
  return new Map(rows.map((row) => [row.person_id, { mailId: row.mail_id, rfcMessageId: row.rfc_message_id }]));
}

/** What a provider call gave back: its id, and the Message-ID when it is known at once (a Gmail send's). */
type ProviderSent = { providerId: string | null; rfcMessageId?: string | null };

/**
 * One provider call for a logged mail, under the mail's idempotency key; the provider's id, or AgentSendError. A
 * Gmail mailbox's mail (agent/senders.ts) goes through the Gmail API; `retry`: its earlier call never came back, so it
 * is looked up in the mailbox first (Resend has the idempotency key for that).
 */
async function callProvider(mail: AgentMailPayload, timeoutMs: number, retry?: { since: string }): Promise<ProviderSent> {
  // The opt-out on the mailbox's own link host (agent/linkHost.ts): the header and the mail's link are the same URL.
  const { unsubscribeUrl } = agentMailLinkUrls({
    mailId: mail.id, token: gtmUnsubscribeToken(mail.id), fromEmail: mail.fromEmail, origin: gtmMailLinkOrigin(),
  });
  if (senderProvider(mail.fromEmail, gmailSenderDomains()) === "gmail") {
    return sendThroughGmail({
      mailId: mail.id, ref: mail.id, messageId: agentGmailMessageId(mail.id, mail.fromEmail),
      to: mail.to, subject: mail.subject, html: mail.html, text: mail.text, fromName: mail.fromName, fromEmail: mail.fromEmail,
      headers: {
        ...mail.thread,
        "List-Unsubscribe": `<${unsubscribeUrl}>, <mailto:${mail.fromEmail}?subject=unsubscribe>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        // While the header is on for the Gmail path (feedbackId.ts); Resend mail gets it from mailKind below.
        ...gmailFeedbackIdHeaders(mail.thread ? "gtm-followup" : "gtm-first"),
      },
    }, { timeoutMs, lookFirst: Boolean(retry), since: retry?.since ?? null });
  }
  try {
    const sent = await sendResendEmail({
      from: gtmFromHeader({ fromName: mail.fromName, fromEmail: mail.fromEmail }),
      to: mail.to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      replyTo: mail.fromEmail,
      headers: {
        ...mail.thread,
        "List-Unsubscribe": `<${unsubscribeUrl}>, <mailto:${mail.fromEmail}?subject=unsubscribe>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      idempotencyKey: `gtm-agent-mail:${mail.id}`,
      mailKind: mail.thread ? "gtm-followup" : "gtm-first",
      signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)),
    });
    return { providerId: sent.id ?? null };
  } catch (error) {
    throw new AgentSendError(classifySendError(error), mail.id, mail.fromEmail);
  }
}

/** The row after a provider call: sent with its id (tried twice), or what the failure means for it. */
async function recordProviderCall(mailId: string, outcome: ProviderSent | { error: AgentSendError }) {
  const table = gtmMailsTable(getSupabaseAdmin());
  if ("providerId" in outcome) {
    // A Gmail send's Message-ID is known now; a Resend one is filled by the reply reader (replies.server.ts).
    const rfc = outcome.rfcMessageId ? { rfc_message_id: outcome.rfcMessageId } : {};
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { error } = await table.update({ status: "sent", provider_message_id: outcome.providerId, error: null, ...rfc }).eq("id", mailId);
      if (!error) return;
      console.error("[gtm-agent] sent but the log update failed", mailId, error);
    }
    return;
  }
  const { kind, message } = outcome.error;
  // An unknown outcome stays "sending" (the next tick asks again with the same key); a refusal never went out.
  const patch = kind === "unknown" ? { error: message.slice(0, 1_000) } : { status: "failed", error: message.slice(0, 1_000) };
  const { error } = await table.update(patch).eq("id", mailId).eq("status", "sending");
  if (error) console.error("[gtm-agent] send failed and the log update failed", mailId, error);
}

export async function deliverAgentMail(args: {
  person: Pick<AgentPerson, "id" | "email" | "language">;
  postings: AgentPosting[];
  /** A general mail's events (agent/events.server.ts). */
  events?: readonly AgentOfferEvent[];
  settings: AgentSettings;
  /** The Ops user the mail is logged under (gtm_mails.sent_by): who turned the agent on. */
  sentBy: string;
  followup: boolean;
  /** The mail's text, for the mailbox it goes from (its name signs the mail). */
  render: (mailId: string, links: { harperUrl: string; unsubscribeUrl: string }, sender: { name: string; email: string }) => { subject: string; html: string; text: string };
  /** The provider call's time limit (the tick's end is near). */
  timeoutMs?: number;
  /** A mail the person asked for on Harper's job page: no 30-day rule, no daily cap (the opt-out list still applies). */
  requested?: boolean;
  /** The tick's mailboxes (agent/senders.server.ts tickSenderPlan); none: read for this mail. */
  senders?: SenderPlan;
}): Promise<AgentSendResult> {
  if (!gtmWritesEnabled()) throw new GtmWritesOffError();
  const senderProblem = agentSenderProblem(args.settings);
  if (senderProblem) return { status: "blocked", mailId: null, reason: senderProblem };
  const to = String(args.person.email ?? "").trim().toLowerCase();
  if (!to) return { status: "blocked", mailId: null, reason: "메일 주소가 없어요" };
  // The mailbox: a follow-up's is its first mail's (its thread); a first mail's is the pick (a job-page request and a
  // test may go over a mailbox's daily max). None free: nothing is logged and the mail waits ("오늘 보낼 수 있는 …").
  const plan = args.senders ?? await buildSenderPlan(args.settings);
  const first = args.followup ? (await firstMailSenders([args.person.id])).get(args.person.id) : undefined;
  let sender: { name: string; email: string } | null = null;
  if (args.followup) {
    const thread = plan.thread(first?.fromEmail);
    if (!thread.sender) return { status: "blocked", mailId: null, reason: `오늘 보낼 수 있는 메일함이 없어요 · ${thread.wait}` };
    sender = thread.sender;
  } else {
    sender = plan.first({ overCap: Boolean(args.requested) || isHarperAddress(to) });
    if (!sender) return { status: "blocked", mailId: null, reason: "오늘 보낼 수 있는 메일함이 없어요" };
  }
  const chosen = { name: sender.name.trim(), email: sender.email.trim().toLowerCase() };
  const admin = getSupabaseAdmin();
  const origin = gtmMailLinkOrigin();
  // The links on the chosen mailbox's own domain (G, agent/linkHost.ts): jobs.talentharper.com for a talentharper.com
  // mailbox, matchharper.com otherwise.
  const links = (mailId: string) => agentMailLinkUrls({ mailId, token: gtmUnsubscribeToken(mailId), fromEmail: chosen.email, origin });
  const from = { from_name: chosen.name, from_email: chosen.email };
  const facts = mailFacts(args.person, args.postings, args.events ?? []);
  const block = async (reason: string): Promise<AgentSendResult> => {
    const mailId = randomUUID();
    const rendered = args.render(mailId, links(mailId), chosen);
    const { error } = await gtmMailsTable(admin).insert({
      ...facts, ...from, id: mailId, to_email: to, subject: rendered.subject, html: rendered.html, text_body: rendered.text,
      sent_by: args.sentBy, status: "blocked", error: reason,
    });
    if (error) throw error;
    return { status: "blocked", mailId, reason };
  };

  const { data: suppressed, error: suppressedError } = await admin.from("external_contact_suppressions")
    .select("reason").eq("email_hash", externalEmailHash(to)).maybeSingle();
  if (suppressedError) throw suppressedError;
  if (suppressed) return block(`보내지 않았어요 · 연락 받지 않기 목록(${suppressed.reason})`);

  if (!isHarperAddress(to) && !args.requested) {
    const { data: recent, error: recentError } = await gtmMailsTable(admin).select("created_at,agent_person_id")
      .eq("audience", "candidate").eq("to_email", to).in("status", ["sending", "sent"])
      .gte("created_at", new Date(Date.now() - RECENT_CONTACT_DAYS * DAY_MS).toISOString())
      .order("created_at", { ascending: false }).limit(5);
    if (recentError) throw recentError;
    const others = ((recent ?? []) as Array<{ created_at: string; agent_person_id: string | null }>)
      .filter((row) => !(args.followup && row.agent_person_id === args.person.id));
    if (others.length) return block("30일 안에 같은 사람에게 보낸 메일이 있어요");
    // With a list each mailbox's own max is the limit, already kept by the pick above (Shaun 12/2: "한도는 계정별로").
    if (!capsPerMailbox(args.settings) && await countAgentMailsToday() >= args.settings.dailyMailCap) {
      return block("오늘 보낼 수 있는 메일을 다 썼어요");
    }
  }

  // A follow-up answers the first mail (read before the row is logged, so a failed read sends nothing).
  const mailId = randomUUID();
  const rendered = args.render(mailId, links(mailId), chosen);
  // Logged as "sending" before the provider call: a tick killed during the call leaves this row for the next one.
  const { error: insertError } = await gtmMailsTable(admin).insert({
    ...facts, ...from, id: mailId, to_email: to, subject: rendered.subject, html: rendered.html, text_body: rendered.text,
    sent_by: args.sentBy, status: "sending",
  });
  if (insertError) throw insertError;
  const payload: AgentMailPayload = {
    id: mailId, to, subject: rendered.subject, html: rendered.html, text: rendered.text, fromName: from.from_name, fromEmail: from.from_email,
    thread: threadHeaders(first?.rfcMessageId),
  };
  try {
    const sent = await callProvider(payload, args.timeoutMs ?? SEND_CALL_TIMEOUT_MS);
    await recordProviderCall(mailId, sent);
    plan.spend(chosen.email);
    // A candidate's cold mail (not one the person asked for) counts against the mailbox's cold cap (agent/coldPlan.ts).
    if (!args.requested) plan.spendCold(chosen.email);
    return { status: "sent", mailId, sentAt: new Date().toISOString(), subject: rendered.subject };
  } catch (error) {
    if (error instanceof AgentSendError) await recordProviderCall(mailId, { error });
    throw error;
  }
}

/** An agent mail logged as "sending" whose provider call never came back (agent/run.server.ts settles it). */
export type AgentPendingMail = AgentMailPayload & { personId: string | null; createdAt: string };

/**
 * Candidate agent mails still "sending" after `graceMs` (a call in flight is younger), the oldest first. Company mails
 * (audience company) are settled by agent/companyMail.server.ts, with their thread headers.
 */
export async function listPendingAgentMails(graceMs: number, limit: number): Promise<AgentPendingMail[]> {
  const { data, error } = await gtmMailsTable(getSupabaseAdmin())
    .select("id,agent_person_id,to_email,subject,html,text_body,from_name,from_email,created_at")
    .eq("campaign", "agent").eq("audience", "candidate").eq("status", "sending").lt("created_at", new Date(Date.now() - graceMs).toISOString())
    .order("created_at", { ascending: true }).limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as Array<{
    id: string; agent_person_id: string | null; to_email: string; subject: string; html: string; text_body: string;
    from_name: string | null; from_email: string | null; created_at: string;
  }>;
  // A follow-up is asked again with the same thread headers as its first call (a person's mail that is not their first).
  const firsts = await firstMailMessageIds(rows.flatMap((row) => (row.agent_person_id ? [row.agent_person_id] : [])));
  return rows.map((row) => {
    const first = row.agent_person_id ? firsts.get(row.agent_person_id) : undefined;
    return {
      id: row.id, personId: row.agent_person_id, to: row.to_email, subject: row.subject, html: row.html, text: row.text_body,
      fromName: row.from_name ?? "", fromEmail: row.from_email ?? "", createdAt: row.created_at,
      thread: first && first.mailId !== row.id ? threadHeaders(first.rfcMessageId) : {},
    };
  });
}

/**
 * Asks the provider again for a mail stuck in "sending", with the same request and idempotency key (within the
 * provider's 24 hours): a mail it already accepted comes back as accepted (not sent twice), one it never got goes
 * out now. Sent → the row is sent; otherwise AgentSendError as for a first call.
 */
export async function resendAgentMail(mail: AgentPendingMail, timeoutMs = SEND_CALL_TIMEOUT_MS): Promise<{ mailId: string; sentAt: string }> {
  if (!gtmWritesEnabled()) throw new GtmWritesOffError();
  try {
    const sent = await callProvider(mail, timeoutMs, { since: mail.createdAt });
    await recordProviderCall(mail.id, sent);
    return { mailId: mail.id, sentAt: new Date().toISOString() };
  } catch (error) {
    if (error instanceof AgentSendError) await recordProviderCall(mail.id, { error });
    throw error;
  }
}

/** Ends a stuck mail without asking the provider: sent (it is known to have gone out) or failed (with why). */
export async function closePendingAgentMail(mailId: string, status: "sent" | "failed", reason: string | null): Promise<void> {
  const { error } = await gtmMailsTable(getSupabaseAdmin()).update({ status, error: reason?.slice(0, 1_000) ?? null })
    .eq("id", mailId).eq("status", "sending");
  if (error) throw error;
}
