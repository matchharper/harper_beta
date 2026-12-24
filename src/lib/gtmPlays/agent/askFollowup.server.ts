import "server-only";

import { randomUUID } from "node:crypto";
import { externalEmailHash } from "@/lib/org/agent/externalInvite.server";
import { derivedUuidV4 } from "../companyInviteRole";
import { gtmRead, gtmWrite } from "../db.server";
import { kstDayWindow } from "../sendLimit";
import {
  ASK_FOLLOWUP_STOP_DAYS, CLOSE_AFTER_ASK_DAYS, CLOSE_AFTER_NUDGE_DAYS, askMarkKey, nudgeDueAt, parseAskMarks, planAskFollowups,
  type AskCandidate, type AskDoneMark, type AskFollowupIo, type AskNoticeKey, type AskPlan, type AskThread,
} from "./askFollowup";
import { postingKey, type CompanyMailFacts, type CompanyNudgeIo } from "./companyMail";
import { interestSignals } from "./conversation.server";
import { isBlockedCompany } from "./exclusion.server";
import type { SendZone } from "./sendZones";
import { mapAtOnce } from "./tickRules";
import type { AgentEvent } from "./types";

/**
 * The follow-up of asks a company did not answer (agent/askFollowup.ts has the rules) against the real tables: the
 * threads with asks (gtm_mails, campaign agent, audience company), what the company and the team wrote in them
 * (gtm_agent_messages), the relays (gtm_agent_relays), the candidates (gtm_agent_people, the opt-out list, their Harper
 * account, their mails with Ashley). The notice marks live on each thread's first company mail
 * (gtm_mails.company_mail.askFollowup), claimed with a conditional update; no table or column of their own.
 */

const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : "");

/** What the reader takes from the company mail side (agent/companyMail.server.ts), passed in so the two do not import each other. */
export type AskFollowupDeps = {
  /** The posting is still open, outside and not a customer's (null: not known). The asking candidate's id finds its snapshot. */
  postingOpen: (postingUrl: string, personId: string) => Promise<boolean | null>;
  /** Ops' blocked domains (settings.signals.blockedDomains). */
  blockedDomains: readonly string[];
};

/**
 * Threads read at once (each its posting and the blocked list; the GTM pool has 3 connections). One at a time, the 52
 * threads of 12/24 took minutes on every pass and ran the send tick into the route's limit.
 */
const THREADS_AT_ONCE = 3;

/** A thread's nudge id: derived from the thread, so a thread gets one nudge ever (a second insert conflicts). */
export const nudgeMailId = (threadRootId: string) => derivedUuidV4(`gtm-company-nudge:${threadRootId.trim().toLowerCase()}`);

type ThreadRow = {
  id: string; root_id: string; status: string; delivery_status: string | null; unsubscribed: boolean; to_email: string;
  posting_url: string | null; company_name: string | null; posting_title: string | null; created_at: string | Date;
  company_mail: Partial<CompanyMailFacts> | null;
};
type CompanyRow = { root_mail_id: string | null; email: string; occurred_at: string | Date; decision: string | null; author: string };
type RelayRow = { person_id: string; company_mail_id: string | null; company_email: string };
type CandidateFactRow = { email: string; withdrawn: boolean; undecided: boolean; ashley_at: string | Date | null };

const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && UUID.test(id)) : []);

/** The candidates a company mail carried (its agreements): askedPersonIds, or everyone it counted before 11/21. */
const carriedBy = (facts: ThreadRow["company_mail"]) =>
  Array.isArray(facts?.askedPersonIds) ? idsOf(facts?.askedPersonIds) : idsOf(facts?.interestedPersonIds);

async function suppressedSet(emails: readonly string[]): Promise<Set<string>> {
  const addresses = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (!addresses.length) return new Set();
  const byHash = new Map(addresses.map((email): [string, string] => [externalEmailHash(email), email]));
  const rows = await gtmRead((sql) => sql<Array<{ email_hash: string }>>`
    select email_hash from public.external_contact_suppressions where email_hash = any(${[...byHash.keys()]}::text[])
  `);
  return new Set(rows.map((row) => byHash.get(row.email_hash)).filter((email): email is string => Boolean(email)));
}

/** The threads with asks of the last ASK_FOLLOWUP_STOP_DAYS days and the candidates they carried, as the planner reads them. */
export async function readAskFollowupInput(now: Date, deps: AskFollowupDeps): Promise<{ threads: AskThread[]; candidates: Map<string, AskCandidate> }> {
  const since = new Date(now.getTime() - ASK_FOLLOWUP_STOP_DAYS * DAY_MS);
  const rows = await gtmRead((sql) => sql<ThreadRow[]>`
    with roots as (
      select distinct coalesce(nullif(a.company_mail ->> 'threadRootId', ''), a.id::text) as root_id
      from public.gtm_mails a
      where a.campaign = 'agent' and a.audience = 'company' and a.status in ('sending', 'sent') and a.created_at >= ${since}
        and jsonb_typeof(a.company_mail -> 'askedPersonIds') = 'array' and jsonb_array_length(a.company_mail -> 'askedPersonIds') > 0
    )
    select m.id::text as id, coalesce(nullif(m.company_mail ->> 'threadRootId', ''), m.id::text) as root_id, m.status,
      m.delivery_status, m.unsubscribed_at is not null as unsubscribed, lower(btrim(m.to_email)) as to_email, m.posting_url,
      m.company_name, m.posting ->> 'title' as posting_title, m.created_at, m.company_mail
    from public.gtm_mails m
    where m.campaign = 'agent' and m.audience = 'company'
      and coalesce(nullif(m.company_mail ->> 'threadRootId', ''), m.id::text) in (select root_id from roots)
    order by m.created_at
  `);
  if (!rows.length) return { threads: [], candidates: new Map() };
  const byRoot = new Map<string, ThreadRow[]>();
  for (const row of rows) byRoot.set(row.root_id, [...(byRoot.get(row.root_id) ?? []), row]);

  const mailIds = rows.map((row) => row.id);
  const addresses = [...new Set(rows.map((row) => row.to_email).filter(Boolean))];
  const personIds = [...new Set(rows.filter((row) => row.company_mail?.variant !== "nudge").flatMap((row) => carriedBy(row.company_mail)))];
  const [companyRows, relayRows, signals, suppressedCompanies] = await Promise.all([
    gtmRead((sql) => sql<CompanyRow[]>`
      select c.root_mail_id::text as root_mail_id, lower(btrim(c.counterpart_email)) as email, c.occurred_at, c.decision, c.author
      from public.gtm_agent_messages c
      where c.counterpart_kind = 'company' and ((c.direction = 'inbound' and c.author = 'counterpart') or c.author = 'human')
        and (c.root_mail_id = any(${mailIds}::uuid[]) or lower(btrim(c.counterpart_email)) = any(${addresses}::text[]))
        and c.occurred_at >= ${since}
    `),
    personIds.length ? gtmRead((sql) => sql<RelayRow[]>`
      select r.person_id::text as person_id, r.company_mail_id::text as company_mail_id, lower(btrim(r.company_email)) as company_email
      from public.gtm_agent_relays r where r.person_id = any(${personIds}::uuid[])
    `) : Promise.resolve([] as RelayRow[]),
    interestSignals({ since: since.toISOString() }),
    suppressedSet(addresses),
  ]);

  const read = await mapAtOnce([...byRoot], THREADS_AT_ONCE, async ([rootId, mails]): Promise<AskThread | null> => {
    const earlier = mails.filter((mail) => mail.company_mail?.variant !== "nudge" && (mail.status === "sent" || mail.status === "sending"));
    const root = earlier.find((mail) => mail.id === rootId) ?? earlier[0];
    const last = earlier[earlier.length - 1];
    if (!root || !last) return null;
    const nudgeRow = mails.find((mail) => mail.company_mail?.variant === "nudge") ?? null;
    const threadIds = new Set(mails.map((mail) => mail.id));
    const toEmail = last.to_email;
    const startedAt = new Date(root.created_at).getTime();
    const theirs = companyRows.filter((row) => (row.root_mail_id && threadIds.has(row.root_mail_id)) || row.email === toEmail)
      .filter((row) => new Date(row.occurred_at).getTime() >= startedAt);
    const companyMails = theirs.filter((row) => row.author === "counterpart");
    const asks = new Map<string, { askedAt: string }>();
    for (const mail of earlier) {
      for (const personId of carriedBy(mail.company_mail)) if (!asks.has(personId)) asks.set(personId, { askedAt: iso(mail.created_at) });
    }
    if (!asks.size) return null;
    const companyName = (root.company_name ?? "").trim();
    const blocked = await isBlockedCompany({ names: [companyName], email: toEmail }, deps.blockedDomains).catch(() => false);
    const postingUrl = (root.posting_url ?? "").trim();
    const key = postingKey(postingUrl);
    const thread: AskThread = {
      rootId: root.id, postingUrl, companyName, postingTitle: (root.posting_title ?? "").trim(), toEmail,
      lastMailAt: iso(last.created_at),
      nudge: nudgeRow ? {
        id: nudgeRow.id, status: nudgeRow.status === "sent" ? "sent" : nudgeRow.status === "sending" ? "sending" : "failed",
        at: iso(nudgeRow.created_at), personIds: idsOf(nudgeRow.company_mail?.nudgedPersonIds),
      } : null,
      asks: [...asks].map(([personId, ask]) => ({
        personId, askedAt: ask.askedAt,
        question: signals.some((signal) => signal.personId === personId && postingKey(signal.postingUrl) === key
          && Boolean(signal.question?.trim()) && signal.at <= ask.askedAt),
      })),
      marks: parseAskMarks(root.company_mail?.askFollowup),
      company: {
        undecided: companyMails.some((row) => row.decision === null),
        stopped: companyMails.some((row) => row.decision === "stop"),
        wrote: companyMails.length > 0,
      },
      relayed: [...new Set(relayRows.filter((row) => (row.company_mail_id && threadIds.has(row.company_mail_id)) || row.company_email === toEmail)
        .map((row) => row.person_id))],
      // The company mails' complaint brake (companyMail.server.ts companyMailsStopped) is not in here: it is ours, held
      // until Ops turns the agent off and on, and says nothing of this company. While it holds, a due nudge waits (the
      // send tick sends no company mail), as on a day with no room, and the ask closes past NUDGE_MAX_AGE_DAYS.
      reachable: !blocked && !suppressedCompanies.has(toEmail)
        && !mails.some((mail) => mail.unsubscribed || mail.delivery_status === "bounced" || mail.delivery_status === "complained"),
      postingOpen: null,
      humanOwned: theirs.some((row) => row.author === "human"),
    };
    // The posting is read only where it decides something now: a nudge that is due and could go, or a closing note
    // that may be due (a closed posting means no late answer can come, so the note does not promise one).
    const nowMs = now.getTime();
    const nudgeMayGo = !thread.nudge && !thread.company.wrote && !thread.humanOwned && nowMs >= nudgeDueAt(thread.lastMailAt).getTime();
    const closeMayBeDue = thread.asks.some((ask) => nowMs >= Date.parse(ask.askedAt) + CLOSE_AFTER_ASK_DAYS * DAY_MS)
      || (thread.nudge?.status === "sent" && nowMs >= Date.parse(thread.nudge.at) + CLOSE_AFTER_NUDGE_DAYS * DAY_MS);
    if (thread.reachable && !thread.company.stopped && (nudgeMayGo || closeMayBeDue)) {
      thread.postingOpen = await deps.postingOpen(postingUrl, thread.asks[0].personId).catch(() => null);
    }
    return thread;
  });
  const threads = read.filter((thread): thread is AskThread => thread !== null);
  return { threads, candidates: await readCandidates([...new Set(threads.flatMap((thread) => thread.asks.map((ask) => ask.personId)))]) };
}

/** The asked candidates: opted out or bounced, a test, gone from Harper, a mail of theirs not answered yet, Ashley's last mail. */
async function readCandidates(personIds: readonly string[]): Promise<Map<string, AskCandidate>> {
  if (!personIds.length) return new Map();
  const people = await gtmRead((sql) => sql<Array<{ id: string; is_test: boolean | null; events: AgentEvent[] | null; email: string | null }>>`
    select p.id::text as id, p.is_test, p.events, coalesce(lower(btrim(fm.to_email)), lower(btrim(p.email))) as email
    from public.gtm_agent_people p left join public.gtm_mails fm on fm.id = p.mail_id
    where p.id = any(${[...personIds]}::uuid[])
  `);
  const emails = [...new Set(people.map((person) => person.email ?? "").filter(Boolean))];
  const [facts, suppressed] = await Promise.all([
    emails.length ? gtmRead((sql) => sql<CandidateFactRow[]>`
      select e.email,
        exists (select 1 from public.talent_users t where lower(t.email) = e.email and t.deleted_at is not null)
          and not exists (select 1 from public.talent_users t where lower(t.email) = e.email and t.deleted_at is null) as withdrawn,
        exists (select 1 from public.gtm_agent_messages m where m.direction = 'inbound' and m.author = 'counterpart'
          and m.counterpart_kind = 'candidate' and m.decision is null and lower(m.counterpart_email) = e.email) as undecided,
        (select max(m.occurred_at) from public.gtm_agent_messages m
          where m.author = 'ashley' and m.send_status = 'sent' and lower(m.counterpart_email) = e.email) as ashley_at
      from unnest(${emails}::text[]) as e(email)
    `) : Promise.resolve([] as CandidateFactRow[]),
    suppressedSet(emails),
  ]);
  const byEmail = new Map(facts.map((row): [string, CandidateFactRow] => [row.email, row]));
  return new Map(people.map((person): [string, AskCandidate] => {
    const email = person.email ?? "";
    const fact = byEmail.get(email);
    const events = person.events ?? [];
    return [person.id, {
      personId: person.id,
      stopped: !email || suppressed.has(email) || events.some((event) => event.kind === "unsubscribed" || event.kind === "bounced"),
      isTest: Boolean(person.is_test),
      withdrawn: Boolean(fact?.withdrawn),
      undecidedInbound: Boolean(fact?.undecided),
      ashleyMailAt: fact?.ashley_at ? iso(fact.ashley_at) : null,
    }];
  }));
}

/** What is due now (askFollowup.ts planAskFollowups over readAskFollowupInput). */
export async function askFollowupPlan(now: Date, deps: AskFollowupDeps): Promise<AskPlan> {
  const input = await readAskFollowupInput(now, deps);
  return planAskFollowups({ now, ...input });
}

/** Nudges made on now's Korea-time day (any status): NUDGES_A_DAY. */
async function nudgesMadeToday(now: Date): Promise<number> {
  const day = kstDayWindow(now);
  const [row] = await gtmRead((sql) => sql<Array<{ n: number }>>`
    select count(*)::int as n from public.gtm_mails
    where campaign = 'agent' and audience = 'company' and company_mail ->> 'variant' = 'nudge'
      and created_at >= ${day.start}::timestamptz and created_at < ${day.end}::timestamptz
  `);
  return Number(row?.n ?? 0);
}

/** The send tick's nudges (companyMail.ts runCompanyNudges): the plan read once, when there is something to send. */
export function companyNudgeIo(now: Date, deps: AskFollowupDeps): CompanyNudgeIo {
  let plan: Promise<AskPlan> | null = null;
  return {
    due: async () => (await (plan ??= askFollowupPlan(now, deps))).nudges,
    madeToday: () => nudgesMadeToday(now),
    mailId: nudgeMailId,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Notice marks (company_mail.askFollowup on the thread's first mail)

class AskClaimTaken extends Error {}

const markPath = (field: string) => ["askFollowup", field];

/**
 * Takes these asks' step for one mail, all or nothing (one transaction): each mark set to pending with the claim id
 * where it is none yet, failed, or pending from a tick that died (or this same claim). False when any is taken or done.
 */
async function claimAskNotices(keys: readonly AskNoticeKey[], claimId: string): Promise<boolean> {
  if (!keys.length) return false;
  try {
    return await gtmWrite(async (sql) => {
      for (const key of keys) {
        const field = askMarkKey(key.personId, key.step);
        const rows = await sql<Array<{ id: string }>>`
          update public.gtm_mails
          set company_mail = jsonb_set(coalesce(company_mail, '{}'::jsonb), '{askFollowup}',
            coalesce(company_mail -> 'askFollowup', '{}'::jsonb) || jsonb_build_object(${field}::text, jsonb_build_object(
              'state', 'pending', 'at', now(), 'claimId', ${claimId}::text,
              'tries', coalesce((company_mail #>> ${markPath(field).concat("tries")}::text[])::int, 0))))
          where id = ${key.threadRootId}::uuid and campaign = 'agent' and audience = 'company'
            and (company_mail #> ${markPath(field)}::text[] is null
              or company_mail #>> ${markPath(field).concat("state")}::text[] = 'failed'
              or (company_mail #>> ${markPath(field).concat("state")}::text[] = 'pending'
                and (company_mail #>> ${markPath(field).concat("claimId")}::text[] = ${claimId}::text
                  or (company_mail #>> ${markPath(field).concat("at")}::text[])::timestamptz < now() - interval '15 minutes')))
          returning id::text as id
        `;
        if (!rows.length) throw new AskClaimTaken();
      }
      return true;
    });
  } catch (error) {
    if (error instanceof AskClaimTaken) return false;
    throw error;
  }
}

/** The steps ended (done, how). A step already done stays as it was. */
async function endAskNotices(keys: readonly AskNoticeKey[], mark: AskDoneMark): Promise<void> {
  if (!keys.length) return;
  await gtmWrite(async (sql) => {
    for (const key of keys) {
      const field = askMarkKey(key.personId, key.step);
      const done = { state: "done", at: new Date().toISOString(), how: mark.how, why: mark.why ?? null, providerId: mark.providerId ?? null, claimId: mark.claimId ?? null };
      await sql`
        update public.gtm_mails
        set company_mail = jsonb_set(coalesce(company_mail, '{}'::jsonb), '{askFollowup}',
          coalesce(company_mail -> 'askFollowup', '{}'::jsonb) || jsonb_build_object(${field}::text, ${sql.json(done as never)}::jsonb))
        where id = ${key.threadRootId}::uuid and campaign = 'agent' and audience = 'company'
          and coalesce(company_mail #>> ${markPath(field).concat("state")}::text[], '') <> 'done'
      `;
    }
  });
}

/** The claimed mail did not go: failed with one more try (only while this claim holds the step). */
async function releaseAskNotices(keys: readonly AskNoticeKey[], claimId: string, error: string): Promise<void> {
  if (!keys.length) return;
  await gtmWrite(async (sql) => {
    for (const key of keys) {
      const field = askMarkKey(key.personId, key.step);
      await sql`
        update public.gtm_mails
        set company_mail = jsonb_set(coalesce(company_mail, '{}'::jsonb), '{askFollowup}',
          coalesce(company_mail -> 'askFollowup', '{}'::jsonb) || jsonb_build_object(${field}::text, jsonb_build_object(
            'state', 'failed', 'at', now(), 'claimId', ${claimId}::text, 'error', ${error.slice(0, 300)}::text,
            'tries', coalesce((company_mail #>> ${markPath(field).concat("tries")}::text[])::int, 0) + 1)))
        where id = ${key.threadRootId}::uuid and campaign = 'agent' and audience = 'company'
          and company_mail #>> ${markPath(field).concat("state")}::text[] = 'pending'
          and company_mail #>> ${markPath(field).concat("claimId")}::text[] = ${claimId}::text
      `;
    }
  });
}

/** An Ashley mail went to this address after `since`. */
async function ashleyMailedSince(email: string, since: string): Promise<boolean> {
  const address = email.trim().toLowerCase();
  if (!address || !Number.isFinite(Date.parse(since))) return false;
  const [row] = await gtmRead((sql) => sql<Array<{ any: boolean }>>`
    select exists (select 1 from public.gtm_agent_messages m where m.author = 'ashley' and m.send_status = 'sent'
      and lower(m.counterpart_email) = ${address} and m.occurred_at >= ${new Date(since)}) as any
  `);
  return Boolean(row?.any);
}

/** Ashley's notices (ashleyAgent.ts tellAskFollowups) against the real tables. */
export function askFollowupIo(args: { enabled: boolean; deps: AskFollowupDeps; windowOpen: (zone: SendZone, at: Date) => boolean }): AskFollowupIo {
  return {
    enabled: args.enabled,
    plan: async (now) => {
      const { notices, ends } = await askFollowupPlan(now, args.deps);
      return { notices, ends };
    },
    claim: claimAskNotices,
    end: endAskNotices,
    release: releaseAskNotices,
    newClaimId: () => randomUUID(),
    windowOpen: args.windowOpen,
    mailedSince: ashleyMailedSince,
  };
}
