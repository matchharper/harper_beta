import "server-only";

import { gmailSenderDomains, gmailServiceAccountConfigured } from "@/lib/contentsEngine/gmail";
import { gtmRead } from "../db.server";
import { kstDayWindow } from "../sendLimit";
import { GTM_SENDER_DOMAIN } from "../shared";
import {
  cleanSenderEmail, effectiveSenders, firstRoomTotal, pickSender, primarySender, senderBraked, senderDomain, senderProvider, senderRoomTotal,
  threadSender, type AgentSender, type SenderBrake, type SenderPickState, type ThreadSender,
} from "./senders";
import { followupShareLeft } from "./followupGate";
import { followupShareFree } from "./switches";
import { coldCapToday, domainColdRoom } from "./coldPlan";
import { kstClock } from "./people";
import { readSenderBrakes } from "./store.server";
import type { AgentSettings } from "./types";

/**
 * #5 sending mailboxes on the server (rules in agent/senders.ts): which mailbox a mail goes from this tick, each
 * mailbox's mails today, its brake, whether this server can send as it, and the numbers its brake and /ops read.
 */

/** A mailbox on a Gmail sending domain whose Workspace's service account this server does not have. */
export function senderSetupProblem(email: string): string | null {
  if (senderProvider(email, gmailSenderDomains()) !== "gmail") return null;
  return gmailServiceAccountConfigured(email) ? null : `이 서버에 ${senderDomain(email)} Google 서비스 계정 키가 없어요`;
}

/** Each address's agent mails of now's Korea-time day (sending or sent, candidates and companies; tests aside). */
export async function senderUseToday(now = new Date()): Promise<Map<string, number>> {
  const day = kstDayWindow(now);
  const rows = await gtmRead((sql) => sql<Array<{ email: string; n: number }>>`
    select lower(btrim(from_email)) as email, count(*)::int as n from public.gtm_mails
    where campaign = 'agent' and status in ('sending', 'sent') and from_email is not null
      and created_at >= ${day.start}::timestamptz and created_at < ${day.end}::timestamptz
      and to_email not like ${`%@${GTM_SENDER_DOMAIN}`}
    group by 1
  `);
  return new Map(rows.map((row) => [row.email, Number(row.n)] as const));
}

/**
 * Each address's follow-ups of now's Korea-time day (agent/followupGate.ts: at most FOLLOWUP_SHARE of its daily max):
 * the candidate mails sending or sent today that are not the person's first mail (as /ops counts 후속, views.server.ts).
 */
export async function followupUseToday(now = new Date()): Promise<Map<string, number>> {
  const day = kstDayWindow(now);
  const rows = await gtmRead((sql) => sql<Array<{ email: string; n: number }>>`
    select lower(btrim(m.from_email)) as email, count(*)::int as n
    from public.gtm_mails m join public.gtm_agent_people p on p.id = m.agent_person_id
    where m.campaign = 'agent' and m.audience = 'candidate' and m.status in ('sending', 'sent') and m.from_email is not null
      and p.mail_id is not null and m.id <> p.mail_id
      and m.created_at >= ${day.start}::timestamptz and m.created_at < ${day.end}::timestamptz
      and m.to_email not like ${`%@${GTM_SENDER_DOMAIN}`}
    group by 1
  `);
  return new Map(rows.map((row) => [row.email, Number(row.n)] as const));
}

/**
 * Each address's candidate cold mails of a Korea-time day (agent/coldPlan.ts): first mails and follow-ups to candidates,
 * not job-page requests (the person asked) nor company mails; tests aside. `daysBack`: 0 today, 1 the day before.
 */
export async function coldUseOn(now = new Date(), daysBack = 0): Promise<Map<string, number>> {
  const day = kstDayWindow(new Date(now.getTime() - daysBack * 86_400_000));
  const rows = await gtmRead((sql) => sql<Array<{ email: string; n: number }>>`
    select lower(btrim(m.from_email)) as email, count(*)::int as n
    from public.gtm_mails m join public.gtm_agent_people p on p.id = m.agent_person_id
    where m.campaign = 'agent' and m.audience = 'candidate' and m.status in ('sending', 'sent') and m.from_email is not null
      and p.method <> 'request' and not coalesce(p.is_test, false)
      and m.created_at >= ${day.start}::timestamptz and m.created_at < ${day.end}::timestamptz
      and m.to_email not like ${`%@${GTM_SENDER_DOMAIN}`}
    group by 1
  `);
  return new Map(rows.map((row) => [row.email, Number(row.n)] as const));
}

/** The candidates each address's agent mails of now's Korea-time day went to (the mails senderUseToday counts). */
export async function senderPeopleToday(now = new Date()): Promise<Map<string, string[]>> {
  const day = kstDayWindow(now);
  const rows = await gtmRead((sql) => sql<Array<{ email: string; ids: string[] | null }>>`
    select lower(btrim(from_email)) as email, array_agg(distinct agent_person_id::text) as ids from public.gtm_mails
    where campaign = 'agent' and audience = 'candidate' and status in ('sending', 'sent') and from_email is not null
      and agent_person_id is not null
      and created_at >= ${day.start}::timestamptz and created_at < ${day.end}::timestamptz
      and to_email not like ${`%@${GTM_SENDER_DOMAIN}`}
    group by 1
  `);
  return new Map(rows.map((row) => [row.email, row.ids ?? []] as const));
}

/**
 * Which mailbox a mail goes from in one tick (or one job-page request): built once with the mailboxes' numbers and
 * kept up as mails go. A mailbox whose provider refused or did not answer is held for the rest of the tick (the others
 * go on); `held` keeps why, for the run's problems and the alert.
 */
export type SenderPlan = {
  senders: AgentSender[];
  brakes: Record<string, SenderBrake>;
  used: Map<string, number>;
  /** Cannot send now, with why: braked, not set up on this server, held this tick. */
  unavailable: Map<string, string>;
  held: Map<string, string>;
  /** A candidate's first mail (`overCap`: a job-page request, which may go over a mailbox's daily max). */
  first: (options?: { overCap?: boolean }) => AgentSender | null;
  /** A company thread's first mail: the first mailbox that is on. */
  company: () => ThreadSender;
  /** A thread's next mail: the mailbox its first mail went from. */
  thread: (firstFrom: string | null | undefined) => ThreadSender;
  /** What the mailboxes that can send now may still send today, together (Infinity: one has no max of its own). */
  roomTotal: () => number;
  /**
   * First mails they may still send today, together, under their cold caps and the domain's, less the follow-ups still
   * planned today by mailbox (agent/senders.ts firstRoomTotal).
   */
  firstRoomTotal: (reserved?: ReadonlyMap<string, number>) => number;
  spend: (email: string) => void;
  /**
   * Follow-ups this mailbox may still send today (agent/followupGate.ts FOLLOWUP_SHARE of its daily max); no share
   * inside the restart's 2-week window (agent/switches.ts).
   */
  followupRoom: (email: string | null | undefined) => number;
  spendFollowup: (email: string | null | undefined) => void;
  /** A candidate's cold mail sent from the mailbox (first mail or follow-up; not a job-page request). */
  spendCold: (email: string | null | undefined) => void;
  /** Cold mails the mailbox may still send today (agent/coldPlan.ts); unlimited without a plan. */
  coldRoom: (email: string | null | undefined) => number;
  /** Holds a mailbox for the rest of the tick; whether another one can still send. */
  hold: (email: string | null | undefined, why: string) => boolean;
};

export async function buildSenderPlan(
  settings: Pick<AgentSettings, "senders" | "senderEmail" | "senderName"> & Partial<Pick<AgentSettings, "followupShareFreeUntil">>, now = new Date(),
): Promise<SenderPlan> {
  const senders = effectiveSenders(settings);
  // Without a saved list the one older sender sends everything, as before (no brake of its own, no thread rule).
  const listed = Boolean(settings.senders?.length);
  // 콜드 한도 일정 (agent/coldPlan.ts): read only when a mailbox has one.
  const planned = senders.some((sender) => sender.coldPlan);
  const [used, brakes, followups, cold, coldYesterday] = await Promise.all([
    senderUseToday(now), listed ? readSenderBrakes() : Promise.resolve<Record<string, SenderBrake>>({}), followupUseToday(now),
    planned ? coldUseOn(now) : Promise.resolve(new Map<string, number>()),
    planned ? coldUseOn(now, 1) : Promise.resolve(new Map<string, number>()),
  ]);
  const today = kstClock(now).day;
  const domainOf = (email: string) => email.split("@")[1] ?? "";
  // A domain with a warming mailbox: at most 1.3 times the day before (agent/coldPlan.ts domainColdRoom).
  const warming = new Set(senders.filter((sender) => sender.coldPlan?.kind === "warmup").map((sender) => domainOf(sender.email)));
  const domainSum = (counts: ReadonlyMap<string, number>, domain: string) =>
    [...counts].reduce((sum, [email, n]) => (domainOf(email) === domain ? sum + n : sum), 0);
  const domainRoom = (domain: string) => (warming.has(domain)
    ? domainColdRoom(domainSum(coldYesterday, domain), domainSum(cold, domain)) : Number.POSITIVE_INFINITY);
  const coldRoom = (email: string) => {
    const sender = senders.find((item) => item.email === email);
    const cap = sender ? coldCapToday(sender, today) : null;
    if (cap === null || !sender) return Number.POSITIVE_INFINITY;
    return Math.min(cap - (cold.get(email) ?? 0), domainRoom(domainOf(email)));
  };
  const unavailable = new Map<string, string>();
  for (const sender of senders) {
    const brake = brakes[sender.email];
    const why = senderBraked(brake) ? brake?.reason || "자동 정지 중이에요" : senderSetupProblem(sender.email);
    if (why) unavailable.set(sender.email, why);
  }
  const held = new Map<string, string>();
  // A first mail also needs its mailbox's schedule started: a plan without a start is 시드 대기 (agent/coldPlan.ts,
  // Shaun 12/14) and sends no first mails until its seed checks pass. Follow-ups read coldRoom itself (below).
  const firstRoom = (email: string) => {
    const sender = senders.find((item) => item.email === email);
    return sender?.coldPlan && !sender.coldPlan.start ? 0 : coldRoom(email);
  };
  const state: SenderPickState = { senders, used, unavailable, coldRoom: firstRoom };
  const only = senders[0]?.email;
  return {
    senders, brakes, used, unavailable, held,
    first: (options) => pickSender(state, options),
    company: () => threadSender(state, listed ? primarySender(senders.filter((sender) => sender.enabled))?.email ?? only : only),
    thread: (firstFrom) => threadSender(state, listed ? firstFrom : only),
    roomTotal: () => senderRoomTotal(state),
    firstRoomTotal: (reserved) => firstRoomTotal(state, { reserved, domainRoom }),
    spend: (email) => {
      const address = cleanSenderEmail(email);
      used.set(address, (used.get(address) ?? 0) + 1);
    },
    followupRoom: (email) => {
      const address = cleanSenderEmail(email);
      const sender = senders.find((item) => item.email === address);
      if (!sender) return 0;
      // The restart's 2 weeks (agent/switches.ts): no 30% share, only the mailbox's daily max (senderRoomLeft) holds them.
      const share = followupShareFree({ followupShareFreeUntil: settings.followupShareFreeUntil ?? null }, now)
        ? Number.POSITIVE_INFINITY : followupShareLeft(sender.dailyCap, followups.get(address) ?? 0);
      // A follow-up is cold mail too: the mailbox's cold cap holds it (agent/coldPlan.ts).
      return Math.min(share, coldRoom(address));
    },
    spendFollowup: (email) => {
      const address = cleanSenderEmail(email);
      followups.set(address, (followups.get(address) ?? 0) + 1);
    },
    spendCold: (email) => {
      const address = cleanSenderEmail(email);
      cold.set(address, (cold.get(address) ?? 0) + 1);
    },
    coldRoom: (email) => coldRoom(cleanSenderEmail(email)),
    hold: (email, why) => {
      const address = cleanSenderEmail(email);
      if (address) {
        held.set(address, why);
        unavailable.set(address, `이번 실행에서는 보내지 않아요 · ${why}`);
      }
      return senderRoomTotal(state) > 0;
    },
  };
}

// One plan per send tick: first mails, follow-ups and company mails get the same `now` from runAgentSendTick.
const plans = new WeakMap<Date, Promise<SenderPlan>>();

/** The tick's plan (`now`: the tick's own Date, as sendPace.server.ts keys its budget). */
export function tickSenderPlan(settings: Pick<AgentSettings, "senders" | "senderEmail" | "senderName">, now: Date): Promise<SenderPlan> {
  let plan = plans.get(now);
  if (!plan) {
    plan = buildSenderPlan(settings, now);
    plans.set(now, plan);
    // A failed read is not kept: the next caller reads again.
    plan.catch(() => { if (plans.get(now) === plan) plans.delete(now); });
  }
  return plan;
}

/** The first mail of each of these people: its id, the mailbox it went from and its Message-ID (when known). */
export async function firstMailSenders(personIds: readonly string[]): Promise<Map<string, {
  mailId: string; fromEmail: string; fromName: string; rfcMessageId: string | null;
  /** The subject the first mail went with (its follow-up answers it, "Re: …"; F picks it per person). */
  subject: string;
}>> {
  const ids = [...new Set(personIds)].filter(Boolean);
  if (!ids.length) return new Map();
  const rows = await gtmRead((sql) => sql<Array<{
    person_id: string; mail_id: string; from_email: string | null; from_name: string | null; rfc_message_id: string | null; subject: string | null;
  }>>`
    select p.id::text as person_id, f.id::text as mail_id, lower(btrim(f.from_email)) as from_email, f.from_name, f.rfc_message_id, f.subject
    from public.gtm_agent_people p join public.gtm_mails f on f.id = p.mail_id
    where p.id = any(${ids}::uuid[])
  `);
  return new Map(rows.map((row) => [row.person_id, {
    mailId: row.mail_id, fromEmail: row.from_email ?? "", fromName: row.from_name ?? "", rfcMessageId: row.rfc_message_id || null,
    subject: row.subject ?? "",
  }] as const));
}

/** The mailbox a company thread's first mail went from (its next mails go from it too), when known. */
export async function companyThreadSender(rootMailId: string | null | undefined): Promise<string | null> {
  if (!rootMailId) return null;
  const [row] = await gtmRead((sql) => sql<Array<{ from_email: string | null }>>`
    select lower(btrim(from_email)) as from_email from public.gtm_mails where id = ${rootMailId}::uuid
  `);
  return row?.from_email || null;
}

/**
 * Each mailbox's mails of the last `days` days (as agentDeliveryStats: from when the agent was last turned on, and
 * from when Ops turned that mailbox on again after its brake): sent, hard bounces, spam complaints. Tests and job-page
 * requests aside, as there.
 */
export async function agentDeliveryStatsBySender(
  days: number, senders: readonly string[], brakes: Readonly<Record<string, SenderBrake>> = {},
): Promise<Map<string, { sent: number; bounced: number; complained: number }>> {
  const emails = [...new Set(senders.map(cleanSenderEmail).filter(Boolean))];
  if (!emails.length) return new Map();
  // As text (a timestamptz parameter is serialized as a JS Date: "-infinity" would throw); "" is no restart.
  const sinces = emails.map((email) => {
    const since = brakes[email]?.since ?? "";
    return Number.isFinite(Date.parse(since)) ? new Date(since).toISOString() : "";
  });
  const rows = await gtmRead((sql) => sql<Array<{ email: string; sent: number; bounced: number; complained: number }>>`
    with since as (
      select greatest(now() - make_interval(days => ${days}::int), coalesce(brake_since, '-infinity'::timestamptz)) as at
      from public.gtm_agent_settings where id
    )
    select s.email,
      count(m.id) filter (where m.status in ('sending', 'sent'))::int as sent,
      count(m.id) filter (where m.delivery_status = 'bounced')::int as bounced,
      count(m.id) filter (where m.delivery_status = 'complained')::int as complained
    from unnest(${emails}::text[], ${sinces}::text[]) as s(email, since)
    join public.gtm_mails m on lower(btrim(m.from_email)) = s.email and m.campaign = 'agent'
      and m.created_at >= greatest(coalesce(nullif(s.since, '')::timestamptz, '-infinity'::timestamptz), (select at from since))
    left join public.gtm_agent_people p on p.id = m.agent_person_id
    where not coalesce(p.is_test, false) and p.method is distinct from 'request'
    group by 1
  `);
  return new Map(rows.map((row) => [row.email, { sent: Number(row.sent), bounced: Number(row.bounced), complained: Number(row.complained) }] as const));
}

/**
 * The addresses agent mail went from within `days` (the reply window): their mailboxes are read for replies even when
 * Ops took them off the list (their threads can still be answered).
 */
export async function recentSenderAddresses(days: number): Promise<string[]> {
  const rows = await gtmRead((sql) => sql<Array<{ email: string }>>`
    select distinct lower(btrim(from_email)) as email from public.gtm_mails
    where campaign = 'agent' and from_email is not null
      and (status = 'sent' or (status = 'sending' and provider_message_id is not null))
      and created_at > now() - make_interval(days => ${days}::int)
  `);
  return rows.map((row) => row.email).filter(Boolean);
}
