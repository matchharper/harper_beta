import "server-only";

import { randomUUID } from "node:crypto";
import { gmailSenderDomains } from "@/lib/contentsEngine/gmail";
import { sendResendEmail } from "@/lib/email/send";
import { externalEmailHash } from "@/lib/org/agent/externalInvite.server";
import type { RoleStartBrief } from "@/lib/org/roleStart/brief";
import { JOB_MUST, buildBroadPool, ensureJobScores, jdQueryText } from "@/lib/org/roleStart/fastPath";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { isSameOrg } from "../cardPrivacy";
import { HARPER_WORKSPACE_ID, gtmWritesEnabled } from "../constants";
import { gtmRead, gtmWrite, type GtmReadSql } from "../db.server";
import { gtmStructuredCall } from "../llm.server";
import { gtmMailsTable, gtmUnsubscribeUrl, type GtmPostingSnapshot } from "../mailSend.server";
import { kstDayWindow } from "../sendLimit";
import { GTM_SENDER_DOMAIN, companyDomain, gtmFromHeader, gtmMailLinkOrigin } from "../shared";
import { agentAlert } from "./alerts.server";
import { channelRoomLeft, type AgentChannelKey } from "./channels";
import {
  COMPANY_MAILS_STOPPED, COMPANY_MEMBERS_MAX, COMPANY_MEMBERS_RECOUNT_MS, COMPANY_MEMBERS_WAIT_MS, DUPLICATE_MAIL, LOOKUP_NOT_TODAY, SOURCING_LEADS_PER_TICK,
  askedPersonIds,
  canAskCompanyFrom, type CompanyAsk, comparableHost,
  companyAddressStep, companyLinePrompt, companyLineSchema, hiringEmailFromText, matchesCustomer, parseCompanyLines, postingKey, runCompanyMailsWith,
  type CompanyAddress, type CompanyContactLookup, type CompanyContactPoster, type CompanyHistoryWriter, type CompanyMailFacts,
  type CompanyMailIo, type CompanyMailRecord, type CompanyMailTickResult, type CompanyPostingFacts, type CompanySendResult,
  type CompanySourcingIo, type CustomerWorkspace, type InterestedPerson, type LineRequest, type OutgoingCompanyMail, type WrittenLine,
  type StrongMember, sameCompany,
} from "./companyMail";
import {
  OPENING_SCHEMA, SOURCING_POST_MAX_DAYS, SOURCING_RECENT_DAYS, openingFromEvents, openingNote, openingPrompt, parseOpening,
  sourcingSkipNote, type RecentCompanyMail, type SourcedOpening, type SourcingLead,
} from "./companySourcing";
import { measured } from "./compose.server";
import { askMarkKey, parseAskMarks } from "./askFollowup";
import { companyNudgeIo, type AskFollowupDeps } from "./askFollowup.server";
import type { ConversationStore, InterestSignal } from "./conversation";
import { EMAIL_LOOKUP_ESTIMATE_USD, EMAIL_LOOKUP_RUN_USD, lookupTimedOut } from "./emailLookup";
import { cancelEmailLookup, checkCompanyContactLookup, startCompanyContactLookup } from "./emailLookup.server";
import { agentGmailMessageId } from "./gmailMime";
import { agentSenderProblem } from "./mailRules";
import { detectLanguage } from "./match";
import { closePendingAgentMail, countAgentMailsToday } from "./send.server";
import { capsPerMailbox, senderProvider } from "./senders";
import { companyThreadSender, tickSenderPlan, type SenderPlan } from "./senders.server";
import { sendThroughGmail } from "./senderSend.server";
import { AgentSendError, IDEMPOTENCY_WINDOW_MS, classifySendError } from "./sendErrors";
import { sendWindowNow } from "./sendPace.server";
import { isBlockedCompany } from "./exclusion.server";
import { lookupSettleUsd, newWorkCapUsd } from "./spend";
import { mayAgentSpend, recordAgentSpend } from "./spend.server";
import { mapAgentPerson, readAgentPerson, readAgentSettings, readChannelBrakes, updateAgentPerson } from "./store.server";
import { MEMBER_SEARCH_UNTIL_MS, mayStartCompanyMail, maySendNow, sendCallTimeoutMs } from "./tickRules";
import type { AgentPerson, AgentSettings } from "./types";
import { gmailFeedbackIdHeaders } from "@/lib/email/feedbackId";
import { repliesOn } from "./switches";
import { realMailUnsubscribeHeaders } from "./unsubscribeHeader";

/**
 * #5 non-customer company mail against the real tables, the provider, Exa and the model (the rules and the tick are
 * agent/companyMail.ts runCompanyMailsWith; the words agent/companyMailCopy.ts):
 *   - signals: the reply store's interest signals (agent/conversation.server.ts, injected);
 *   - a posting: the candidate mail's posting snapshot (kind, Role) and its company_roles row (open, text);
 *     customers are workspaces with is_internal (not Harper's), by Role or by name;
 *   - members: the old #2 member search (fastPath buildBroadPool on the company_readable_talents_v1 can_show_new rule,
 *     the company's own employees out, job-title match ≥ JOB_MUST), kept a day in gtm_agent_company_postings;
 *   - the address: the posting's own hiring address, else one paid Exa lookup per posting (logged as lookup spend);
 *   - the mail: a gtm_mails row (campaign agent, audience company: the company mails' own daily cap), sent through Resend as the
 *     first mails are, with the thread's In-Reply-To / References on a follow-up;
 *   - company sourcing (Shaun 11/23): the hiring posts (gtm_agent_people giver_kind hiring_leader), the 30-day company
 *     rule's mails, the opening's one model call (kept as a timeline note), the poster's lookup, the skip reason
 *     (skip_reason + a note), the company_post channel's count today and its brake numbers (companySourcingDeliveryStats).
 */

const AGENT = "agent";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** fastPath's pool needs a Role id for its non-replay branch; the replay branch (used here) never reads it. */
const NO_ROLE = "00000000-0000-0000-0000-000000000000";
/** Members read by the job-title match after the similarity ranking (the old #2 search read take × 3). */
const MEMBERS_CONSIDERED = 60;
/** Member searches (an embedding and two ranking queries each) one tick runs at most; the rest wait a tick. */
const MEMBER_SEARCHES_PER_TICK = 2;
/** Paid hiring-contact lookups one tick starts at most. */
const LOOKUP_STARTS_PER_TICK = 1;
/** A company mail stuck in "sending" is asked about again after this (a call in flight is younger). */
const PENDING_GRACE_MS = 2 * 60_000;
const PENDING_MAILS = 5;
/** The posting's text kept on the mail (the landing makes the company's Role from it). */
const POSTING_TEXT_CHARS = 16_000;
const DAY_MS = 86_400_000;
/** The web's String.trim() in SQL (company_readable_talents_v1 compares blocked names after it). */
const JS_TRIM = String.raw`^[\u0009-\u000d    -     　﻿]+|[\u0009-\u000d    -     　﻿]+$`;
/** Job boards and ATS hosts: a posting URL there says nothing about the company's own domain. */
const JOB_BOARD_HOST = /(^|\.)(linkedin\.com|greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|wanted\.co\.kr|saramin\.co\.kr|jobkorea\.co\.kr|rocketpunch\.com|jumpit\.co\.kr|remember\.co\.kr|notion\.site|notion\.so|indeed\.com|glassdoor\.com|myworkdayjobs\.com|workday\.com|smartrecruiters\.com|recruitee\.com|breezy\.hr|bamboohr\.com|teamtailor\.com|ninehire\.com|greetinghr\.com|matchharper\.com|google\.com|forms\.gle)$/i;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error ?? "unknown error"));
const iso = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : null);

function postingDomain(url: string | null) {
  try {
    const host = new URL(String(url ?? "")).hostname.toLowerCase().replace(/^www\./, "");
    return host && !JOB_BOARD_HOST.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** The spellings of one posting URL as stored (with and without a trailing slash). */
function urlVariants(url: string): string[] {
  const trimmed = url.trim();
  const bare = trimmed.replace(/\/+$/, "");
  return [...new Set([trimmed, bare, `${bare}/`].filter(Boolean))];
}

// ---------------------------------------------------------------------------------------------------------------
// The posting

type SnapshotRow = { kind: string | null; role_id: string | null; company_name: string | null; title: string | null; location: string | null };

/** The posting as the interested candidates' mails proposed it (the mail's snapshot first, then the person row's). */
async function postingSnapshot(sql: GtmReadSql, url: string, personIds: readonly string[]): Promise<SnapshotRow | null> {
  const ids = personIds.filter((id) => UUID.test(id));
  if (!ids.length) return null;
  const key = postingKey(url);
  const [row] = await sql<SnapshotRow[]>`
    with snapshots as (
      select e.value as posting, 0 as rank, m.created_at as at
      from public.gtm_mails m
      cross join lateral jsonb_array_elements(case when jsonb_typeof(m.postings) = 'array' then m.postings else '[]'::jsonb end) e(value)
      where m.campaign = 'agent' and m.audience = 'candidate' and m.agent_person_id = any(${ids}::uuid[])
      union all
      select e.value, 1, p.updated_at
      from public.gtm_agent_people p
      cross join lateral jsonb_array_elements(case when jsonb_typeof(p.postings) = 'array' then p.postings else '[]'::jsonb end) e(value)
      where p.id = any(${ids}::uuid[])
    )
    select posting ->> 'kind' as kind, posting ->> 'roleId' as role_id, posting ->> 'companyName' as company_name,
      posting ->> 'title' as title, posting ->> 'location' as location
    from snapshots
    where lower(regexp_replace(btrim(coalesce(posting ->> 'url', '')), '/+$', '')) = ${key}
    order by rank, at desc limit 1
  `;
  return row ?? null;
}

type RoleRow = {
  role_id: string; name: string | null; description: string | null; location_text: string | null; source_type: string | null;
  open: boolean; workspace_id: string | null; company_name: string | null; published_name: string | null;
  homepage_url: string | null; is_internal: boolean | null;
};

async function postingRole(sql: GtmReadSql, roleId: string | null, url: string): Promise<RoleRow | null> {
  const [row] = await sql<RoleRow[]>`
    select r.role_id::text as role_id, r.name, r.description, r.location_text, r.source_type,
      (not coalesce(r.is_expired, false) and (r.expires_at is null or r.expires_at > now())
        and coalesce(lower(btrim(r.status)), 'active') in ('active', 'top_priority')) as open,
      w.company_workspace_id::text as workspace_id, w.company_name, w.published_name, w.homepage_url, w.is_internal
    from public.company_roles r
    left join public.company_workspace w on w.company_workspace_id = r.company_workspace_id
    where ${roleId ? sql`r.role_id = ${roleId}::uuid` : sql`r.external_jd_url = any(${urlVariants(url)}::text[])`}
    order by r.updated_at desc nulls last limit 1
  `;
  return row ?? null;
}

/**
 * A Harper customer: a workspace of theirs on Harper (is_internal, not Harper's own), by id, by name
 * (agent/companyMail.ts matchesCustomer: (주)/legal suffixes set aside) or by web domain.
 */
async function readCustomers(): Promise<CustomerWorkspace[]> {
  const rows = await gtmRead((sql) => sql<Array<{
    id: string; company_name: string | null; published_name: string | null; homepage_url: string | null; signup_domain: string | null;
    review_domain: string | null;
  }>>`
    select c.company_workspace_id::text as id, c.company_name, c.published_name, c.homepage_url, c.signup_domain, c.review_domain
    from public.company_workspace c
    where c.is_internal is true and c.company_workspace_id <> ${HARPER_WORKSPACE_ID}::uuid
  `);
  return rows.map((row) => ({
    id: row.id, names: [row.company_name, row.published_name], domains: [row.homepage_url, row.signup_domain, row.review_domain],
  }));
}

/** One read of the customers serves the postings read together (a pass reads ~110 of them, each read them again). */
const CUSTOMERS_KEEP_MS = 60_000;
let customersKept: { at: number; rows: Promise<CustomerWorkspace[]> } | null = null;

function recentCustomers(): Promise<CustomerWorkspace[]> {
  if (customersKept && Date.now() - customersKept.at < CUSTOMERS_KEEP_MS) return customersKept.rows;
  const kept = { at: Date.now(), rows: readCustomers() };
  customersKept = kept;
  // A failed read is not kept: the next posting reads again.
  kept.rows.catch(() => { if (customersKept === kept) customersKept = null; });
  return kept.rows;
}

async function isCustomer(names: readonly string[], workspaceId: string | null, domain: string | null, customers?: CustomerWorkspace[]): Promise<boolean> {
  return matchesCustomer(customers ?? await recentCustomers(), { names: names.filter((name) => name.trim()), domain, workspaceId });
}

/**
 * A sourced posting with no Role row (company sourcing, Shaun 11/23): its gtm_agent_company_postings row and the S0's
 * posting snapshot (title, company, place, the post's text), so a later interest gets the S3 in its thread. Null when
 * no sourced mail went for it.
 */
async function readSourcedPosting(url: string): Promise<CompanyPostingFacts | null> {
  const key = postingKey(url);
  const [row] = await gtmRead((sql) => sql<Array<{ company_name: string | null; posting: GtmPostingSnapshot | null }>>`
    select coalesce(nullif(btrim(m.company_name), ''), c.company_name) as company_name, m.posting
    from public.gtm_agent_company_postings c
    join public.gtm_mails m on lower(regexp_replace(btrim(m.posting_url), '/+$', '')) = c.posting_url
    where c.posting_url = ${key} and m.campaign = 'agent' and m.audience = 'company' and m.status in ('sending', 'sent')
      and m.company_mail ->> 'channel' = 'company_post'
    order by m.created_at limit 1
  `);
  const companyName = (row?.posting?.companyName || row?.company_name || "").trim();
  const title = (row?.posting?.title ?? "").trim();
  if (!row || !companyName || !title) return null;
  const text = String(row.posting?.description ?? "").trim().slice(0, POSTING_TEXT_CHARS);
  return {
    postingUrl: url, roleId: null, companyName, title, location: row.posting?.location ?? null,
    open: true, outside: true, customer: await isCustomer([companyName], null, null), text, companyDomain: null,
    language: detectLanguage([title, text], "ko"),
  };
}

/**
 * The posting a group of signals is about: its Role row, else a sourced posting's (readSourcedPosting); null: neither,
 * so nothing to show or count.
 */
export async function readCompanyPosting(signals: readonly InterestSignal[]): Promise<CompanyPostingFacts | null> {
  const first = signals[0];
  if (!first?.postingUrl?.trim()) return null;
  const url = first.postingUrl.trim();
  // One transaction for the two rows: a pass over the agreed postings reads ~110 of them.
  const { snapshot, role } = await gtmRead(async (sql) => {
    const mailed = await postingSnapshot(sql, url, signals.map((signal) => signal.personId));
    const roleId = mailed?.role_id && UUID.test(mailed.role_id) ? mailed.role_id : null;
    return { snapshot: mailed, role: await postingRole(sql, roleId, url) };
  });
  if (!role) return readSourcedPosting(url);
  const companyName = (snapshot?.company_name || role.published_name || role.company_name || first.companyName || "").trim();
  const title = (snapshot?.title || role.name || first.postingTitle || "").trim();
  if (!companyName || !title) return null;
  const kind = snapshot?.kind ?? (role.source_type === "external" ? "external" : null);
  const names = [companyName, role.company_name ?? "", role.published_name ?? ""];
  const domain = companyDomain(role.homepage_url) ?? postingDomain(url);
  const text = String(role.description ?? "").replace(/\r\n/g, "\n").trim().slice(0, POSTING_TEXT_CHARS);
  return {
    postingUrl: url,
    roleId: role.role_id,
    companyName,
    title,
    location: snapshot?.location ?? role.location_text,
    open: Boolean(role.open),
    outside: kind === "external",
    customer: Boolean(role.is_internal) || await isCustomer(names, role.workspace_id, domain),
    text,
    companyDomain: domain,
    language: detectLanguage([title, text], "ko"),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Earlier company mails

type CompanyMailRow = {
  id: string; to_email: string; subject: string; created_at: string | Date; rfc_message_id: string | null;
  company_mail: CompanyMailFacts | null;
};

/** The posting's company mails that went out (or may have: sending), oldest first. */
async function readPreviousMails(url: string): Promise<CompanyMailRecord[]> {
  const rows = await gtmRead((sql) => sql<CompanyMailRow[]>`
    select id::text as id, to_email, subject, created_at, rfc_message_id, company_mail
    from public.gtm_mails
    where campaign = 'agent' and audience = 'company' and status in ('sending', 'sent')
      and posting_url = any(${urlVariants(url)}::text[])
    order by created_at limit 50
  `);
  return rows.map((row) => ({
    id: row.id, toEmail: row.to_email, subject: row.subject, createdAt: iso(row.created_at) ?? "",
    rfcMessageId: row.rfc_message_id, facts: row.company_mail,
  }));
}

/** Company mails of today (Korea time): one mail per company a day. */
async function readMailedToday(now: Date): Promise<Array<{ companyName: string; toEmail: string }>> {
  const day = kstDayWindow(now);
  const rows = await gtmRead((sql) => sql<Array<{ company_name: string | null; to_email: string }>>`
    select company_name, to_email from public.gtm_mails
    where campaign = 'agent' and audience = 'company' and status in ('sending', 'sent')
      and created_at >= ${day.start}::timestamptz and created_at < ${day.end}::timestamptz
  `);
  return rows.map((row) => ({ companyName: row.company_name ?? "", toEmail: row.to_email }));
}

/**
 * A company mail went to this company (the same company by name, companyMail.ts sameCompany) or to this address on
 * now's Korea-time day: Ashley's joined mail to a company waits for the next send day then (Shaun 11/22 16:08).
 */
export async function companyMailedToday(company: { companyName: string; toEmail: string }, now: Date): Promise<boolean> {
  const address = company.toEmail.trim().toLowerCase();
  return (await readMailedToday(now)).some((mail) => mail.toEmail.trim().toLowerCase() === address
    || (Boolean(company.companyName.trim()) && sameCompany(mail.companyName, company.companyName)));
}

/**
 * Company mails stop after a spam complaint on any of them, until the agent is turned off and on again (brake_since,
 * as the automatic brake counts). `newStop`: this complaint was not alerted yet (the Slack alert goes once; with
 * `mark`, it is marked alerted on the mail's company_mail facts).
 */
export async function companyMailsStopped(opts: { mark: boolean } = { mark: true }): Promise<{ stopped: boolean; newStop: boolean }> {
  const [row] = await gtmRead((sql) => sql<Array<{ id: string; alerted: boolean }>>`
    select m.id::text as id, (m.company_mail ->> 'stopAlertedAt') is not null as alerted
    from public.gtm_mails m
    where m.campaign = 'agent' and m.audience = 'company' and m.delivery_status = 'complained'
      and coalesce(m.delivery_event_at, m.created_at) >= coalesce((select s.brake_since from public.gtm_agent_settings s where s.id), '-infinity'::timestamptz)
    order by m.created_at desc limit 1
  `);
  if (!row) return { stopped: false, newStop: false };
  if (row.alerted || !opts.mark) return { stopped: true, newStop: false };
  const marked = await gtmWrite((sql) => sql<Array<{ id: string }>>`
    update public.gtm_mails set company_mail = coalesce(company_mail, '{}'::jsonb) || jsonb_build_object('stopAlertedAt', now())
    where id = ${row.id}::uuid and (company_mail ->> 'stopAlertedAt') is null
    returning id::text as id
  `);
  return { stopped: true, newStop: marked.length > 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// The posting's row (members counted, the address)

type PostingRow = {
  posting_url: string; members_counted_at: string | Date | null; member_ids: string[] | null;
  contact_email: string | null; contact_source: string | null; contact_lookup: CompanyContactLookup | null;
};

async function readPostingRow(key: string): Promise<PostingRow | null> {
  const [row] = await gtmRead((sql) => sql<PostingRow[]>`
    select posting_url, members_counted_at, member_ids::text[] as member_ids, contact_email, contact_source, contact_lookup
    from public.gtm_agent_company_postings where posting_url = ${key}
  `);
  return row ?? null;
}

async function saveMembers(key: string, companyName: string, ids: readonly string[]) {
  await gtmWrite((sql) => sql`
    insert into public.gtm_agent_company_postings (posting_url, company_name, members_counted_at, member_ids)
    values (${key}, ${companyName}, now(), ${[...ids]}::uuid[])
    on conflict (posting_url) do update set company_name = excluded.company_name,
      members_counted_at = excluded.members_counted_at, member_ids = excluded.member_ids, updated_at = now()
  `);
}

async function savePostingAddress(key: string, companyName: string, email: string) {
  await gtmWrite((sql) => sql`
    insert into public.gtm_agent_company_postings (posting_url, company_name, contact_email, contact_source)
    values (${key}, ${companyName}, ${email}, 'posting')
    on conflict (posting_url) do update set contact_email = excluded.contact_email, contact_source = 'posting', updated_at = now()
    where gtm_agent_company_postings.contact_email is distinct from excluded.contact_email
  `);
}

// ---------------------------------------------------------------------------------------------------------------
// Strong Harper members

/** Every name the posting's company goes by (the members' blocked-company check, as the old #2 search). */
async function postingCompanyNames(posting: CompanyPostingFacts): Promise<string[]> {
  const name = posting.companyName.trim();
  const domain = posting.companyDomain;
  const rows = await gtmRead((sql) => sql<Array<{ company_name: string | null; published_name: string | null }>>`
    select w.company_name, w.published_name
    from public.company_workspace w
    where (${name} <> '' and (lower(btrim(w.company_name)) = lower(${name})
        or lower(btrim(coalesce(w.published_name, ''))) = lower(${name})))
      or (${domain}::text is not null and w.homepage_url is not null
        and lower(regexp_replace(regexp_replace(w.homepage_url, '^https?://(www\\.)?', '', 'i'), '[/:?#].*$', '')) = ${domain})
      ${posting.roleId ? sql`or w.company_workspace_id = (select r.company_workspace_id from public.company_roles r where r.role_id = ${posting.roleId}::uuid)` : sql``}
    limit 20
  `);
  return [...new Set([name, ...rows.flatMap((row) => [row.company_name, row.published_name])]
    .map((value) => String(value ?? "").trim()).filter(Boolean))];
}

/**
 * Members the company may see (company_readable_talents_v1 can_show_new: onboarding done, open to matches, internal
 * recommendations not off, not deleted) who did not block the company under any of its names (blocked names after
 * the web's trim, lower-cased, empty ones ignored). `ids`: only among these.
 */
async function visibleMembers(companyNames: readonly string[], ids?: readonly string[]): Promise<string[]> {
  const names = [...new Set(companyNames.map((name) => name.trim()).filter(Boolean))];
  const rows = await gtmRead((sql) => sql<Array<{ talent_id: string }>>`
    select t.user_id::text as talent_id
    from public.talent_users t
    join public.talent_setting s on s.user_id = t.user_id
    where t.deleted_at is null and s.is_onboarding_done is true and s.profile_visibility = 'open_to_matches'
      ${ids ? sql`and t.user_id = any(${[...ids]}::uuid[])` : sql``}
      and not exists (
        select 1 from unnest(coalesce(s.blocked_companies, '{}'::text[])) blocked(name)
        where nullif(lower(regexp_replace(blocked.name, ${JS_TRIM}, '', 'g')), '') in (select lower(n) from unnest(${names}::text[]) n)
      )
  `);
  return rows.map((row) => row.talent_id);
}

/** The Role Start job-title match reads only the Brief's titles: the posting's title is the one title. */
function titleBrief(title: string): RoleStartBrief {
  return { summary: "", hardConditions: [], criteria: [], keywords: [], titles: { matching: [title], nearMiss: [] } };
}

/**
 * Strong members for one posting: the old #2 member search (the Role Start pool by JD similarity on the visible
 * members, the company's current employees left out), then only those whose recent jobs match the posting's title
 * at Role Start's must bar (JOB_MUST), in similarity order, at most COMPANY_MEMBERS_MAX.
 */
async function searchStrongMembers(posting: CompanyPostingFacts): Promise<string[]> {
  const companyNames = await postingCompanyNames(posting);
  const talentIds = await visibleMembers(companyNames);
  if (!talentIds.length) return [];
  const pool = await buildBroadPool({
    roleId: NO_ROLE,
    queryText: jdQueryText({ roleName: `${posting.companyName} ${posting.title}`.trim(), description: posting.text }),
    excludeIds: [],
    replay: { talentIds, companyNames },
  });
  const considered = pool.members.slice(0, MEMBERS_CONSIDERED);
  if (!considered.length) return [];
  const current = await gtmRead((sql) => sql<Array<{ talent_id: string; company_name: string | null }>>`
    select talent_id::text as talent_id, company_name from public.talent_experiences
    where talent_id = any(${considered.map((member) => member.talentId)}::uuid[]) and end_date is null
  `);
  const employees = new Set(current
    .filter((row) => companyNames.some((name) => isSameOrg(name, row.company_name)))
    .map((row) => row.talent_id));
  const scored = { ...pool, members: considered.filter((member) => !employees.has(member.talentId)) };
  await ensureJobScores({ pool: scored, brief: titleBrief(posting.title) });
  const scores = scored.job?.scores ?? {};
  return scored.members
    .filter((member) => {
      const score = scores[member.talentId];
      return typeof score === "number" && score >= JOB_MUST;
    })
    .slice(0, COMPANY_MEMBERS_MAX)
    .map((member) => member.talentId);
}

/** What the lines and the leak check read about the members (names stay in code; the check needs them). */
async function memberFacts(ids: readonly string[]): Promise<StrongMember[]> {
  if (!ids.length) return [];
  const facts = await gtmRead(async (sql) => {
    const [people, experiences, educations] = await Promise.all([
      sql<Array<{ user_id: string; name: string | null; headline: string | null; location: string | null; years: number | null }>>`
        select t.user_id::text as user_id, t.name, t.headline, coalesce(t.current_location, t.location) as location,
          (select extract(epoch from (now() - min(x.start_date)::timestamptz)) / 31557600.0
            from public.talent_experiences x where x.talent_id = t.user_id and x.start_date is not null)::float8 as years
        from public.talent_users t where t.user_id = any(${[...ids]}::uuid[])
      `,
      sql<Array<{ talent_id: string; role: string | null; company_name: string | null; description: string | null; current: boolean }>>`
        select talent_id::text as talent_id, role, company_name, left(description, 500) as description, end_date is null as current
        from public.talent_experiences where talent_id = any(${[...ids]}::uuid[])
        order by talent_id, end_date desc nulls first, start_date desc nulls last
      `,
      sql<Array<{ talent_id: string; school: string | null }>>`
        select talent_id::text as talent_id, school from public.talent_educations
        where talent_id = any(${[...ids]}::uuid[]) order by talent_id, end_date desc nulls first
      `,
    ]);
    return { people, experiences, educations };
  });
  const people = new Map(facts.people.map((row) => [row.user_id, row]));
  return ids.flatMap((id) => {
    const person = people.get(id);
    if (!person) return [];
    return [{
      talentId: id,
      name: person.name,
      headline: person.headline,
      location: person.location,
      years: person.years === null ? null : Number(person.years),
      experiences: facts.experiences.filter((row) => row.talent_id === id).slice(0, 8)
        .map((row) => ({ role: row.role, company: row.company_name, description: row.description, current: Boolean(row.current) })),
      educations: facts.educations.filter((row) => row.talent_id === id).slice(0, 4).map((row) => ({ school: row.school })),
    }];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The address

/** A running lookup looked at once: settled when it ended or ran out of time (spend logged), else as it was. */
async function settleContactLookup(
  key: string, posting: CompanyPostingFacts, lookup: CompanyContactLookup, ctx: TickContext, personId: string,
): Promise<{ email: string | null; lookup: CompanyContactLookup }> {
  if (!lookup.runId) return { email: null, lookup: { ...lookup, state: "done", reason: "start_failed" } };
  let done: { email: string | null; sourceUrl: string | null; costUsd: number; reason: string | null };
  try {
    const check = await checkCompanyContactLookup(lookup.runId, { companyName: posting.companyName, companyDomain: posting.companyDomain });
    if (check.state === "running") {
      if (!lookupTimedOut(lookup, ctx.now)) return { email: null, lookup };
      await cancelEmailLookup(lookup.runId);
      done = { email: null, sourceUrl: null, costUsd: EMAIL_LOOKUP_RUN_USD, reason: "timeout" };
    } else {
      done = check;
    }
  } catch (error) {
    if (!lookupTimedOut(lookup, ctx.now)) return { email: null, lookup };
    console.error("[gtm-agent] company contact lookup unreachable", key, errorText(error));
    done = { email: null, sourceUrl: null, costUsd: EMAIL_LOOKUP_RUN_USD, reason: "failed" };
  }
  const settled: CompanyContactLookup & { sourceUrl?: string | null } = {
    ...lookup, state: "done", finishedAt: ctx.now.toISOString(), costUsd: done.costUsd, reason: done.reason, sourceUrl: done.sourceUrl,
  };
  const updated = await gtmWrite((sql) => sql<Array<{ posting_url: string }>>`
    update public.gtm_agent_company_postings set contact_lookup = ${sql.json(settled as never)},
      contact_email = coalesce(${done.email}::text, contact_email),
      contact_source = case when ${done.email}::text is not null then 'lookup' else contact_source end,
      updated_at = now()
    where posting_url = ${key} and contact_lookup ->> 'state' = 'running' and contact_lookup ->> 'runId' = ${lookup.runId}
    returning posting_url
  `);
  // Settled by another tick already: its spend is logged there.
  if (updated.length) {
    await recordAgentSpend({
      step: "lookup", usd: lookupSettleUsd(done.costUsd, lookup.reservedUsd), runId: ctx.runId, personId, configId: ctx.configId,
    });
  }
  return { email: done.email, lookup: settled };
}

/**
 * Starts the posting's one paid lookup (its estimate logged now, the rest when it ends). False: Exa did not start it.
 * `poster`: a sourced post's author, whose own work address is looked for first (Shaun 11/23).
 */
async function beginContactLookup(
  key: string, posting: CompanyPostingFacts, ctx: TickContext, personId: string, poster: CompanyContactPoster | null = null,
): Promise<boolean> {
  let runId: string;
  try {
    ({ runId } = await startCompanyContactLookup({
      companyName: posting.companyName, title: posting.title, postingUrl: posting.postingUrl,
      companyDomain: posting.companyDomain, location: posting.location, poster,
    }));
  } catch (error) {
    // Nothing ran, nothing is charged: a later tick tries again.
    console.error("[gtm-agent] company contact lookup did not start", key, errorText(error));
    return false;
  }
  await recordAgentSpend({ step: "lookup", usd: EMAIL_LOOKUP_ESTIMATE_USD, runId: ctx.runId, personId, configId: ctx.configId });
  const lookup: CompanyContactLookup = { runId, startedAt: ctx.now.toISOString(), state: "running", reservedUsd: EMAIL_LOOKUP_ESTIMATE_USD };
  await gtmWrite((sql) => sql`
    insert into public.gtm_agent_company_postings (posting_url, company_name, contact_lookup)
    values (${key}, ${posting.companyName}, ${sql.json(lookup as never)})
    on conflict (posting_url) do update set contact_lookup = excluded.contact_lookup, updated_at = now()
  `);
  return true;
}

async function postingAddress(
  posting: CompanyPostingFacts, ctx: TickContext, personId: string, poster: CompanyContactPoster | null = null,
): Promise<CompanyAddress> {
  const key = postingKey(posting.postingUrl);
  const row = await readPostingRow(key);
  let contact = row ? { email: row.contact_source === "lookup" ? row.contact_email : null, lookup: row.contact_lookup } : null;
  if (contact?.lookup?.state === "running") {
    const settled = await settleContactLookup(key, posting, contact.lookup, ctx, personId);
    contact = { email: settled.email ?? contact.email, lookup: settled.lookup };
  }
  const fromPosting = hiringEmailFromText(posting.text, posting.companyDomain);
  const needsLookup = !fromPosting && !contact?.email && !contact?.lookup;
  const mayLookup = needsLookup && ctx.lookupsStarted < LOOKUP_STARTS_PER_TICK
    && await mayAgentSpend(newWorkCapUsd(ctx.settings.dailyCostUsd), EMAIL_LOOKUP_ESTIMATE_USD);
  const step = companyAddressStep({ postingText: posting.text, companyDomain: posting.companyDomain, contact, mayLookup });
  if (step.kind === "address") {
    if (step.source === "posting") await savePostingAddress(key, posting.companyName, step.email);
    return { email: step.email, source: step.source };
  }
  if (step.kind === "start_lookup") {
    ctx.lookupsStarted += 1;
    await beginContactLookup(key, posting, ctx, personId, poster);
    return { waiting: "채용 담당자 주소를 찾기 시작했어요" };
  }
  return step.kind === "waiting" ? { waiting: step.reason } : { none: step.reason };
}

async function isSuppressed(email: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("external_contact_suppressions")
    .select("reason").eq("email_hash", externalEmailHash(email.trim().toLowerCase())).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

// ---------------------------------------------------------------------------------------------------------------
// Lines, notes

async function writeCompanyLines(request: LineRequest, ctx: TickContext): Promise<Record<string, WrittenLine>> {
  if (!request.candidates.length) return {};
  const prompt = companyLinePrompt(request);
  const { value, costUsd } = await measured("company_lines", () => gtmStructuredCall<unknown>({
    label: "gtm-agent:company-lines",
    schemaName: "gtm_agent_company_lines",
    schema: companyLineSchema(request) as unknown as Record<string, unknown>,
    system: prompt.system,
    user: prompt.user,
    maxTokens: 2_000,
  }));
  await recordAgentSpend({ step: "compose", usd: costUsd, runId: ctx.runId, personId: request.personId, configId: ctx.configId });
  return parseCompanyLines(value);
}

/** A timeline line on the interested candidate, once per text (a waiting posting is looked at again and again). */
async function noteOnce(personId: string, text: string): Promise<void> {
  if (!UUID.test(personId)) return;
  const person = await readAgentPerson(personId);
  if (!person || person.events.some((event) => event.kind === "note" && event.note === text)) return;
  await updateAgentPerson(personId, {}, { kind: "note", by: AGENT, note: text });
}

async function interestedPerson(personId: string): Promise<InterestedPerson | null> {
  if (!UUID.test(personId)) return null;
  const person = await readAgentPerson(personId);
  if (!person) return null;
  const optedOut = person.events.some((event) => event.kind === "unsubscribed" || event.kind === "bounced");
  return {
    personId: person.id, name: person.name, headline: person.headline, location: person.location,
    currentCompany: person.currentCompany, profileText: person.profileText, isTest: person.isTest,
    stopped: optedOut || (person.email ? await isSuppressed(person.email) : false),
  };
}

/**
 * Where one of Ashley's candidates stands now, for the company that joined from a company mail (companyInvite.server.ts):
 * stopped (opted out, bounced, on the opt-out list) or a Harper member (an account with their address, or the one that
 * claimed their candidate mail): then they come to the Role as a member, not as a nameless 외부 후보 card.
 */
export async function ashleyCandidateNow(personId: string): Promise<{ stopped: boolean; talentId: string | null } | null> {
  if (!UUID.test(personId)) return null;
  const person = await readAgentPerson(personId);
  if (!person) return null;
  const email = person.email?.trim().toLowerCase() ?? "";
  const stopped = person.events.some((event) => event.kind === "unsubscribed" || event.kind === "bounced")
    || (email ? await isSuppressed(email) : false);
  const [row] = await gtmRead((sql) => sql<Array<{ talent_id: string | null }>>`
    select coalesce(
      (select t.user_id::text from public.talent_users t where ${email} <> '' and lower(t.email) = ${email} and t.deleted_at is null limit 1),
      (select m.claimed_talent_id::text from public.gtm_mails m
        where m.agent_person_id = ${personId}::uuid and m.audience = 'candidate' and m.claimed_talent_id is not null
        order by m.claimed_at desc nulls last limit 1)
    ) as talent_id
  `);
  return { stopped, talentId: row?.talent_id ?? null };
}

// ---------------------------------------------------------------------------------------------------------------
// Sending

/** What a logged company mail sends: built from the row alone, so a retry sends exactly the same request. */
type CompanyMailPayload = {
  id: string; to: string; subject: string; html: string; text: string; fromName: string; fromEmail: string;
  /** In-Reply-To / References in a thread. */
  threadHeaders: Record<string, string>;
};

/** What a provider call gave back: its id, and the Message-ID when it is known at once (a Gmail send's). */
type ProviderSent = { providerId: string | null; rfcMessageId?: string | null };

/**
 * One provider call under the mail's idempotency key (the first mails' sender, From, Reply-To and opt-out headers). A
 * Gmail mailbox's mail goes through the Gmail API (send.server.ts callProvider); `retry`: looked up there first.
 */
async function callProvider(mail: CompanyMailPayload, timeoutMs: number, retry?: { since: string }): Promise<ProviderSent> {
  const unsubscribeUrl = gtmUnsubscribeUrl(mail.id, gtmMailLinkOrigin());
  if (senderProvider(mail.fromEmail, gmailSenderDomains()) === "gmail") {
    return sendThroughGmail({
      mailId: mail.id, ref: mail.id, messageId: agentGmailMessageId(mail.id, mail.fromEmail),
      to: mail.to, subject: mail.subject, html: mail.html, text: mail.text, fromName: mail.fromName, fromEmail: mail.fromEmail,
      headers: {
        ...threadHeadersOf(mail.threadHeaders),
        ...realMailUnsubscribeHeaders(unsubscribeUrl, mail.fromEmail),
        ...gmailFeedbackIdHeaders("gtm-company"),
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
        ...threadHeadersOf(mail.threadHeaders),
        ...realMailUnsubscribeHeaders(unsubscribeUrl, mail.fromEmail),
      },
      idempotencyKey: `gtm-agent-mail:${mail.id}`,
      mailKind: "gtm-company",
      signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)),
    });
    return { providerId: sent.id ?? null };
  } catch (error) {
    throw new AgentSendError(classifySendError(error), mail.id, mail.fromEmail);
  }
}

/** Only the two thread headers are ever taken from the stored facts. */
function threadHeadersOf(headers: Record<string, string> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of ["In-Reply-To", "References"] as const) {
    const value = String(headers?.[name] ?? "").replace(/[\r\n]+/g, " ").trim();
    if (value) out[name] = value.slice(0, 2_000);
  }
  return out;
}

/** The row after a provider call: sent with its id, or failed (refused / not this address), or left "sending" (unknown). */
async function recordProviderCall(mailId: string, outcome: ProviderSent | { error: AgentSendError }) {
  const table = gtmMailsTable(getSupabaseAdmin());
  if ("providerId" in outcome) {
    const rfc = outcome.rfcMessageId ? { rfc_message_id: outcome.rfcMessageId } : {};
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { error } = await table.update({ status: "sent", provider_message_id: outcome.providerId, error: null, ...rfc }).eq("id", mailId);
      if (!error) return;
      console.error("[gtm-agent] company mail sent but the log update failed", mailId, error);
    }
    return;
  }
  const { kind, message } = outcome.error;
  const patch = kind === "unknown" ? { error: message.slice(0, 1_000) } : { status: "failed", error: message.slice(0, 1_000) };
  const { error } = await table.update(patch).eq("id", mailId).eq("status", "sending");
  if (error) console.error("[gtm-agent] company mail failed and the log update failed", mailId, error);
}

async function sendCompanyMail(mail: OutgoingCompanyMail, ctx: TickContext, sentBy: string): Promise<CompanySendResult> {
  // Turned off since the tick started, or the cap filled up meanwhile: nothing more goes out this tick.
  const current = await readAgentSettings();
  // Company mails follow a candidate's reply: 켜짐/꺼짐 and the 답장 switch (agent/switches.ts).
  if (!repliesOn(current)) return { status: "later", reason: "agent_off" };
  if (ctx.ended?.()) return { status: "later", reason: "no_time" };
  // Without a list of mailboxes, the older 하루 메일 수 for company mails; with one, each mailbox's own max (the pick below).
  if (!capsPerMailbox(ctx.settings) && await countAgentMailsToday(ctx.now, "company") >= ctx.settings.dailyMailCap) {
    return { status: "later", reason: "daily_cap" };
  }
  // A sourced thread's mail: the company_post channel turned off (the brake, Ops) or filled up meanwhile.
  if (mail.facts.channel === "company_post" && channelRoomLeft(current.channels?.company_post, await countSourcedMailsToday(ctx.now)) <= 0) {
    return { status: "later", reason: "channel_full" };
  }
  // The mailbox (agent/senders.ts): a thread's next mail from the one its first mail went from, a new thread's from the
  // first mailbox that is on; none free now: later.
  const senders = ctx.senders ?? await tickSenderPlan(ctx.settings, ctx.now);
  const chosen = mail.facts.threadRootId
    ? senders.thread(await companyThreadSender(mail.facts.threadRootId))
    : senders.company();
  if (!chosen.sender) return { status: "later", reason: "sender_wait" };
  const fromName = chosen.sender.name.trim();
  const fromEmail = chosen.sender.email.trim().toLowerCase();
  const to = mail.to.trim().toLowerCase();
  const snapshot: GtmPostingSnapshot = {
    title: mail.posting.title, companyName: mail.posting.companyName, location: mail.posting.location,
    description: mail.posting.text, url: mail.posting.postingUrl,
  };
  // Logged as "sending" before the provider call: a tick killed during the call leaves it for settleStuckMails.
  const { error: insertError } = await gtmMailsTable(getSupabaseAdmin()).insert({
    id: mail.id, campaign: "agent", audience: "company",
    from_name: fromName, from_email: fromEmail, to_email: to,
    company_name: mail.posting.companyName, company_workspace_id: null, role_id: null, posting_url: mail.posting.postingUrl,
    talent_ids: mail.facts.memberIds, language: mail.language,
    subject: mail.subject, html: mail.html, text_body: mail.text, sent_by: sentBy, status: "sending",
    posting: snapshot, postings: null, agent_person_id: mail.personId, company_mail: mail.facts,
  });
  if (insertError) {
    // A nudge's id comes from its thread (askFollowup.server.ts nudgeMailId): the thread's nudge was made before.
    if ((insertError as { code?: string }).code === "23505") return { status: "blocked", reason: DUPLICATE_MAIL };
    throw insertError;
  }
  const payload: CompanyMailPayload = {
    id: mail.id, to, subject: mail.subject, html: mail.html, text: mail.text, fromName, fromEmail, threadHeaders: mail.headers,
  };
  try {
    const sent = await callProvider(payload, sendCallTimeoutMs(ctx.startedAt, Date.now()));
    await recordProviderCall(mail.id, sent);
    senders.spend(fromEmail);
    return { status: "sent" };
  } catch (error) {
    if (!(error instanceof AgentSendError)) throw error;
    await recordProviderCall(mail.id, { error });
    if (error.kind === "recipient") return { status: "blocked", reason: error.message.slice(0, 160) };
    senders.hold(fromEmail, error.message);
    return { status: "paused", reason: error.message };
  }
}

/**
 * Company mails stuck in "sending" (the candidate settle leaves them to this): asked again with the same request,
 * headers and key inside the idempotency window (a mail the provider took is not sent twice); past it the outcome
 * cannot be known and the row fails. Returns why sending pauses, if it does.
 */
async function settleStuckMails(ctx: TickContext): Promise<string | null> {
  const { data, error } = await gtmMailsTable(getSupabaseAdmin())
    .select("id,to_email,subject,html,text_body,from_name,from_email,created_at,company_mail")
    .eq("campaign", "agent").eq("audience", "company").eq("status", "sending")
    .lt("created_at", new Date(Date.now() - PENDING_GRACE_MS).toISOString())
    .order("created_at", { ascending: true }).limit(PENDING_MAILS);
  if (error) throw error;
  const rows = (data ?? []) as Array<{
    id: string; to_email: string; subject: string; html: string; text_body: string; from_name: string | null;
    from_email: string | null; created_at: string; company_mail: CompanyMailFacts | null;
  }>;
  for (const row of rows) {
    if (Date.now() - Date.parse(row.created_at) > IDEMPOTENCY_WINDOW_MS) {
      await closePendingAgentMail(row.id, "failed", "보냈는지 확인할 수 없어 다시 보내지 않아요 (24시간 지남)");
      continue;
    }
    if (!maySendNow(ctx.startedAt, Date.now())) return null;
    try {
      const sent = await callProvider({
        id: row.id, to: row.to_email, subject: row.subject, html: row.html, text: row.text_body,
        fromName: row.from_name ?? "", fromEmail: row.from_email ?? "", threadHeaders: row.company_mail?.headers ?? {},
      }, sendCallTimeoutMs(ctx.startedAt, Date.now()), { since: row.created_at });
      await recordProviderCall(row.id, sent);
    } catch (sendError) {
      if (!(sendError instanceof AgentSendError)) throw sendError;
      await recordProviderCall(row.id, { error: sendError });
      if (sendError.kind !== "recipient") {
        ctx.senders?.hold(row.from_email, sendError.message);
        return sendError.message;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Company sourcing (Shaun 11/23 17:13): the hiring posts' mails (agent/companyMail.ts runSourcedMails)

/** The company_post channel's mails of now's Korea-time day (its S0s and the S3s in their threads), test addresses aside. */
async function countSourcedMailsToday(now: Date): Promise<number> {
  const day = kstDayWindow(now);
  const [row] = await gtmRead((sql) => sql<Array<{ n: number }>>`
    select count(*)::int as n from public.gtm_mails
    where campaign = 'agent' and audience = 'company' and status in ('sending', 'sent')
      and company_mail ->> 'channel' = 'company_post'
      and created_at >= ${day.start}::timestamptz and created_at < ${day.end}::timestamptz
      and to_email not like ${`%@${GTM_SENDER_DOMAIN}`}
  `);
  return Number(row?.n ?? 0);
}

/** A hiring_leader row as the sourcing step reads it. */
function sourcingLead(person: AgentPerson): SourcingLead {
  return {
    personId: person.id, name: person.name, headline: person.headline, profileUrl: person.profileUrl,
    currentCompany: person.currentCompany, location: person.location, postUrl: String(person.signalUrl ?? "").trim(),
    postText: String(person.signalText ?? ""), postAt: person.signalAt, email: person.email, searchGroup: person.searchGroup,
    opening: openingFromEvents(person.events),
  };
}

/**
 * Hiring posts not handled yet (gtm_agent_people giver_kind hiring_leader, still the excluded giver row): no skip reason,
 * no company mail of theirs (sending or sent), a post with its text, not older than SOURCING_POST_MAX_DAYS, no test
 * rows; the newest post first. None before the giver columns exist.
 */
async function readSourcingLeads(now: Date, limit: number): Promise<SourcingLead[]> {
  const since = new Date(now.getTime() - SOURCING_POST_MAX_DAYS * DAY_MS).toISOString();
  try {
    const rows = await gtmRead((sql) => sql<Array<Parameters<typeof mapAgentPerson>[0]>>`
      select p.* from public.gtm_agent_people p
      where p.giver_kind = 'hiring_leader' and p.status = 'excluded' and p.exclude_reason = 'giver'
        and p.skip_reason is null and not p.is_test
        and coalesce(btrim(p.signal_url), '') <> '' and coalesce(btrim(p.signal_text), '') <> ''
        and coalesce(p.signal_at, p.created_at) >= ${since}::timestamptz
        and not exists (
          select 1 from public.gtm_mails m
          where m.agent_person_id = p.id and m.audience = 'company' and m.status in ('sending', 'sent')
        )
      order by p.signal_at desc nulls last, p.created_at desc
      limit ${limit}::int
    `);
    return rows.map((row) => sourcingLead(mapAgentPerson(row)));
  } catch (error) {
    if ((error as { code?: string }).code === "42703") return [];
    throw error;
  }
}

/** Company mails of any campaign of the last SOURCING_RECENT_DAYS days (the 30-day company rule). */
async function readRecentCompanyMails(now: Date): Promise<RecentCompanyMail[]> {
  const since = new Date(now.getTime() - SOURCING_RECENT_DAYS * DAY_MS).toISOString();
  const rows = await gtmRead((sql) => sql<Array<{ company_name: string | null; to_email: string }>>`
    select company_name, to_email from public.gtm_mails
    where audience = 'company' and status in ('sending', 'sent') and created_at >= ${since}::timestamptz
  `);
  return rows.map((row) => ({ companyName: row.company_name ?? "", toEmail: row.to_email }));
}

/**
 * The company's web domain: the website the post shows (agent/companySourcing.ts websiteDomain checked it is in the
 * post), else the homepage of a workspace of that name (not a shared or job-board host). Null when neither.
 */
async function sourcedCompanyDomain(names: readonly string[], postDomain: string | null): Promise<string | null> {
  if (postDomain) return postDomain;
  const lowered = [...new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean))];
  if (!lowered.length) return null;
  const rows = await gtmRead((sql) => sql<Array<{ homepage_url: string | null }>>`
    select w.homepage_url from public.company_workspace w
    where w.homepage_url is not null
      and (lower(btrim(w.company_name)) = any(${lowered}::text[]) or lower(btrim(coalesce(w.published_name, ''))) = any(${lowered}::text[]))
    order by w.updated_at desc nulls last limit 5
  `);
  for (const row of rows) {
    const host = comparableHost(companyDomain(row.homepage_url));
    if (host && !JOB_BOARD_HOST.test(host)) return host;
  }
  return null;
}

/** The one model call that reads a post's opening (agent/companySourcing.ts openingPrompt), logged as compose spend. */
async function readSourcedOpening(lead: SourcingLead, ctx: TickContext): Promise<SourcedOpening | null> {
  // The day's cost cap for new work, as the lookups and the candidate steps: the post waits for a later tick.
  if (!(await mayAgentSpend(newWorkCapUsd(ctx.settings.dailyCostUsd)))) return null;
  const prompt = openingPrompt(lead);
  const { value, costUsd } = await measured("company_sourcing_opening", () => gtmStructuredCall<unknown>({
    label: "gtm-agent:company-sourcing-opening",
    schemaName: "gtm_agent_sourced_opening",
    schema: OPENING_SCHEMA as unknown as Record<string, unknown>,
    system: prompt.system,
    user: prompt.user,
    maxTokens: 1_500,
  }));
  await recordAgentSpend({ step: "compose", usd: costUsd, runId: ctx.runId, personId: lead.personId, configId: ctx.configId });
  return parseOpening(value);
}

/** The sourcing part of the tick's I/O (agent/companyMail.ts CompanySourcingIo). */
function sourcingIo(ctx: TickContext, sourcedToday: { n: number }): CompanySourcingIo {
  let customers: CustomerWorkspace[] | null = null;
  return {
    // Read live: the brake or Ops may turn the channel off during the tick (tick.settings is shared).
    roomLeft: async () => channelRoomLeft(ctx.settings.channels?.company_post, sourcedToday.n),
    leads: () => readSourcingLeads(ctx.now, SOURCING_LEADS_PER_TICK),
    recentMails: () => readRecentCompanyMails(ctx.now),
    customer: async (names, domain) => {
      customers ??= await readCustomers();
      return isCustomer(names, null, domain, customers);
    },
    companyDomain: sourcedCompanyDomain,
    readOpening: (lead) => readSourcedOpening(lead, ctx),
    keepOpening: async (personId, opening) => {
      await updateAgentPerson(personId, {}, { kind: "note", by: AGENT, note: openingNote(opening) });
    },
    address: (posting, lead) => postingAddress(posting, ctx, lead.personId, lead.name?.trim()
      ? { name: lead.name.trim(), title: lead.headline, profileUrl: lead.profileUrl }
      : null),
    skip: async (personId, reason, detail) => {
      await updateAgentPerson(personId, { skipReason: reason }, { kind: "note", by: AGENT, note: sourcingSkipNote(reason, detail) }, ["excluded"]);
    },
  };
}

/**
 * The company_post channel's mails of the last `days` days (its S0s and the S3s in their threads), counted from when
 * the agent was last turned on and from when Ops turned the channel on again (channel_brakes.company_post.since): sent
 * (or sending), hard bounces, spam complaints, in agentDeliveryStatsByChannel's shape (store.server.ts) so the
 * per-channel brake reads it the same way. Test rows never count. Empty when the channel has no mails.
 */
export async function companySourcingDeliveryStats(days: number): Promise<Partial<Record<AgentChannelKey, { sent: number; bounced: number; complained: number }>>> {
  const since = Date.parse((await readChannelBrakes()).company_post?.since ?? "");
  const channelSince = Number.isFinite(since) ? new Date(since).toISOString() : null;
  const [row] = await gtmRead((sql) => sql<Array<{ sent: number; bounced: number; complained: number }>>`
    with since as (
      select greatest(now() - make_interval(days => ${days}::int), coalesce(brake_since, '-infinity'::timestamptz),
        coalesce(${channelSince}::timestamptz, '-infinity'::timestamptz)) as at
      from public.gtm_agent_settings where id
    )
    select count(*) filter (where m.status in ('sending', 'sent'))::int as sent,
      count(*) filter (where m.delivery_status = 'bounced')::int as bounced,
      count(*) filter (where m.delivery_status = 'complained')::int as complained
    from public.gtm_mails m
    left join public.gtm_agent_people p on p.id = m.agent_person_id
    where m.campaign = 'agent' and m.audience = 'company' and m.company_mail ->> 'channel' = 'company_post'
      and m.created_at >= (select at from since) and not coalesce(p.is_test, false)
  `);
  const stats = { sent: Number(row?.sent ?? 0), bounced: Number(row?.bounced ?? 0), complained: Number(row?.complained ?? 0) };
  return stats.sent || stats.bounced || stats.complained ? { company_post: stats } : {};
}

// ---------------------------------------------------------------------------------------------------------------
// The tick and the question Ashley asks before promising a candidate to ask the company

type TickContext = {
  now: Date;
  startedAt: number;
  settings: AgentSettings;
  /** The tick's mailboxes (agent/senders.server.ts), shared with the candidate mails (none: an address lookup only). */
  senders?: SenderPlan;
  runId: string | null;
  configId: string | null;
  lookupsStarted: number;
  memberSearches: number;
  /** The tick left this step (run.server.ts companyMails): nothing more goes out. */
  ended?: () => boolean;
};

export type RunCompanyMailsInput = {
  store: Pick<ConversationStore, "interestSignals" | "history" | "personAnswered" | "ashleyMailedToday">;
  /** The tick's `now`. */
  now: Date;
  settings: AgentSettings;
  /** The Ops user the mails are logged under (gtm_mails.sent_by), as for the first mails. */
  sentBy: string;
  /** When the tick started (Date.now()): sending stops before the tick's end. */
  startedAt: number;
  runId?: string | null;
  configId?: string | null;
  /** Ashley's writer for a thread the company answered; without one such a thread goes to a human. */
  writeWithHistory?: CompanyHistoryWriter;
  /**
   * false: this tick skips the interest mails (no agreement read; run.server.ts interestMailsThisTick), the stop,
   * mails stuck mid-send and company sourcing still run.
   */
  interest?: boolean;
  /**
   * Only these postings' interest mails (their URLs), now: Ashley sends the company mail a candidate just agreed to
   * from her reply (ashleyAgent.ts sendCompanyAsks), instead of leaving it to the next pass over every posting. Their
   * members are counted if they are not yet; mails stuck mid-send and company sourcing are left to the send tick.
   */
  focus?: readonly string[];
  /** With focus: a posting whose members are not counted goes without them (else it waits for their search). */
  withoutMembers?: boolean;
  /** True once the tick left this step (tickRules.ts COMPANY_END_MS): a mail still being made is not sent. */
  ended?: () => boolean;
};

/**
 * One send tick's company mails (run inside sendMails): with a list of mailboxes, within each one's own daily max
 * (they count with the candidate mails from it, Shaun 12/2); without one, under their own daily cap (`dailyMailCap`
 * company mails a day, apart from the candidate mails', Shaun 11/22). Returns what went out, the run's problems (the
 * stop's red line), a provider pause, and why postings wait.
 */
export async function runCompanyMails(input: RunCompanyMailsInput): Promise<CompanyMailTickResult> {
  const empty: CompanyMailTickResult = { sent: 0, problems: [], paused: null, waiting: {}, byPosting: {} };
  if (!gtmWritesEnabled()) return empty;
  const focus = input.focus ? new Set(input.focus.map((url) => postingKey(url)).filter(Boolean)) : null;
  if (focus && !focus.size) return empty;
  const stop = await companyMailsStopped();
  if (stop.stopped) {
    if (stop.newStop) await agentAlert("complaint", COMPANY_MAILS_STOPPED);
    return { ...empty, problems: [COMPANY_MAILS_STOPPED] };
  }
  const { settings, now } = input;
  const ctx: TickContext = {
    now, startedAt: input.startedAt, settings, runId: input.runId ?? null, configId: input.configId ?? null,
    lookupsStarted: 0, memberSearches: 0, senders: await tickSenderPlan(settings, now), ended: input.ended,
  };
  const windowOpen = sendWindowNow(settings, now) && !agentSenderProblem(settings);
  if (windowOpen && !focus) {
    const paused = await settleStuckMails(ctx);
    if (paused) return { ...empty, paused };
  }
  // With a list of mailboxes, what they may still send today (each mail then waits for its own mailbox's room, Shaun 12/2
  // "한도는 계정별로"); without one, company mails have their own day cap, the older 하루 메일 수 (Shaun 11/22).
  const room = ctx.senders?.roomTotal() ?? Number.POSITIVE_INFINITY;
  let quota = capsPerMailbox(settings) && Number.isFinite(room)
    ? Math.max(0, room)
    : Math.max(0, settings.dailyMailCap - await countAgentMailsToday(now, "company"));
  // The sourced ones (and their threads' S3s) also within the company_post channel's daily max (Shaun 11/23).
  const sourcedToday = { n: await countSourcedMailsToday(now) };
  const origin = gtmMailLinkOrigin();

  const io: CompanyMailIo = {
    now,
    senderName: settings.senderName?.trim() ?? "",
    windowOpen,
    // Ashley's own company mails (focus) keep the tick's send limit: her reply waits for them.
    timeLeft: () => !input.ended?.() && (focus ? maySendNow : mayStartCompanyMail)(input.startedAt, Date.now()),
    quotaLeft: async () => quota,
    stopped: async () => false,
    signals: async (since) => {
      if (input.interest === false) return [];
      const signals = await input.store.interestSignals({ since });
      return focus ? signals.filter((signal) => focus.has(postingKey(signal.postingUrl))) : signals;
    },
    posting: readCompanyPosting,
    previousMails: readPreviousMails,
    mailedToday: () => readMailedToday(now),
    ashleyMailedToday: async (email) => Boolean(await input.store.ashleyMailedToday?.(email.trim().toLowerCase(), now)),
    isHumanOwned: (mailId) => input.store.personAnswered(mailId),
    companyReplied: async (toEmail, since) => {
      const after = Date.parse(since);
      return (await input.store.history(toEmail)).some((entry) => entry.author === "counterpart" && Date.parse(entry.at) >= after);
    },
    person: interestedPerson,
    members: async (posting, newestSignalAt, agreedSince) => {
      const key = postingKey(posting.postingUrl);
      const row = await readPostingRow(key);
      const countedAt = row?.members_counted_at ? new Date(row.members_counted_at).getTime() : Number.NaN;
      const current = Number.isFinite(countedAt) && now.getTime() - countedAt < COMPANY_MEMBERS_RECOUNT_MS
        && countedAt >= Date.parse(newestSignalAt);
      if (current) {
        const kept = row?.member_ids ?? [];
        // Still visible now (a member may have hidden their profile or blocked the company since the count).
        const visible = kept.length ? new Set(await visibleMembers(await postingCompanyNames(posting), kept)) : new Set<string>();
        return memberFacts(kept.filter((id) => visible.has(id)));
      }
      // Not counted this tick: the mail waits for the search (a thread's members are fixed by its first mail), unless
      // its agreement has waited long enough (Ashley's reply says so; the sweep reads agreedSince): then it goes with
      // the members counted before, still visible, or none. Sourcing passes no agreedSince and always waits.
      const waitedOut = (focus && input.withoutMembers)
        || (agreedSince !== undefined && now.getTime() - Date.parse(agreedSince) >= COMPANY_MEMBERS_WAIT_MS);
      const notCounted = async () => {
        if (!waitedOut) return null;
        const kept = row?.member_ids ?? [];
        if (!kept.length) return [];
        const visible = new Set(await visibleMembers(await postingCompanyNames(posting), kept));
        return memberFacts(kept.filter((id) => visible.has(id)));
      };
      if (ctx.memberSearches >= MEMBER_SEARCHES_PER_TICK || Date.now() - input.startedAt >= MEMBER_SEARCH_UNTIL_MS) return notCounted();
      ctx.memberSearches += 1;
      let ids: string[];
      try {
        ids = await searchStrongMembers(posting);
      } catch (error) {
        console.error("[gtm-agent] company mail member search", posting.postingUrl, errorText(error));
        return notCounted();
      }
      await saveMembers(key, posting.companyName, ids);
      return memberFacts(ids);
    },
    address: (posting, personId) => postingAddress(posting, ctx, personId),
    suppressed: isSuppressed,
    blockedCompany: (company) => isBlockedCompany(company, ctx.settings.signals.blockedDomains),
    writeLines: (request) => writeCompanyLines(request, ctx),
    newMailId: () => randomUUID(),
    links: (mailId) => ({
      landingUrl: new URL(`/org?gtm=${encodeURIComponent(mailId)}`, origin).toString(),
      unsubscribeUrl: gtmUnsubscribeUrl(mailId, origin),
    }),
    send: async (mail) => {
      const result = await sendCompanyMail(mail, ctx, input.sentBy);
      if (result.status === "sent") {
        quota = Math.max(0, quota - 1);
        if (mail.facts.channel === "company_post") sourcedToday.n += 1;
      }
      return result;
    },
    note: noteOnce,
    writeWithHistory: input.writeWithHistory,
    // The asks a company did not answer (askFollowup.ts): only on the ticks that go through the interest mails.
    nudges: focus || input.interest === false || !settings.signals.askFollowup ? undefined : companyNudgeIo(now, askFollowupDeps(settings)),
    sourcing: focus ? undefined : sourcingIo(ctx, sourcedToday),
  };
  return runCompanyMailsWith(io);
}

/** Whether a posting can still take a company mail: open, an outside posting, not a customer's (null: not known). */
export async function postingStillOpen(postingUrl: string, personId: string): Promise<boolean | null> {
  if (!postingUrl.trim() || !UUID.test(personId)) return null;
  const signal: InterestSignal = {
    personId, postingUrl: postingUrl.trim(), companyName: "", postingTitle: "", question: null, summaryConsent: false,
    at: new Date().toISOString(), messageId: "",
  };
  const posting = await readCompanyPosting([signal]);
  return posting ? posting.open && posting.outside && !posting.customer : null;
}

/** What the ask follow-up reads from this side (agent/askFollowup.server.ts). */
export function askFollowupDeps(settings: AgentSettings): AskFollowupDeps {
  return {
    postingOpen: postingStillOpen,
    blockedDomains: settings.signals.blockedDomains,
  };
}

/**
 * Where asking this posting's company stands for one candidate (agent/companyMail.ts CompanyAsk): "asked" once a
 * company mail of the posting carried them (their agreement, line and question; when it went), else, when a company
 * mail could go at all (agent/companyMail.ts canAskCompanyFrom: an open outside posting of a non-customer, company
 * mails not stopped, not opted out, not a thread a human took over, not a test candidate), "can" with the hiring
 * address known and "checking" while it is not (no lookup yet, or one running), else "no". Ashley offers on "can" and
 * "checking" to see whether Harper can reach the company and, if it can, to ask (Shaun 12/7). Read only. `asIfWritesOn`: the replay asks what production would answer (it never
 * writes).
 */
export async function companyAsk(
  input: { postingUrl: string; personId: string },
  deps: { store?: Pick<ConversationStore, "personAnswered">; asIfWritesOn?: boolean } = {},
): Promise<CompanyAsk> {
  if ((!gtmWritesEnabled() && !deps.asIfWritesOn) || !UUID.test(input.personId) || !input.postingUrl?.trim()) return { state: "no" };
  const signal: InterestSignal = {
    personId: input.personId, postingUrl: input.postingUrl.trim(), companyName: "", postingTitle: "", question: null,
    summaryConsent: false, at: new Date().toISOString(), messageId: "",
  };
  const [posting, stop, person] = await Promise.all([readCompanyPosting([signal]), companyMailsStopped({ mark: false }), readAgentPerson(input.personId)]);
  if (!posting || !person) return { state: "no" };
  const [previous, row] = await Promise.all([readPreviousMails(posting.postingUrl), readPostingRow(postingKey(posting.postingUrl))]);
  const carried = previous.find((mail) => askedPersonIds([mail]).has(input.personId));
  if (carried) {
    // The follow-up of an ask the company did not answer (askFollowup.ts): the thread's nudge that raised it, and the
    // closing note it got (marked on the thread's first mail).
    const rootId = carried.facts?.threadRootId ?? carried.id;
    const nudge = previous.find((mail) => mail.facts?.variant === "nudge" && (mail.facts.threadRootId ?? mail.id) === rootId
      && (mail.facts.nudgedPersonIds ?? []).includes(input.personId));
    const closed = parseAskMarks(previous.find((mail) => mail.id === rootId)?.facts?.askFollowup)[askMarkKey(input.personId, "closed")];
    return {
      state: "asked", at: carried.createdAt, followedUpAt: nudge?.createdAt ?? null,
      endedAt: closed?.state === "done" && closed.how === "mail" ? closed.at : null,
    };
  }
  const knownEmail = previous.length
    ? previous[previous.length - 1].toEmail
    : hiringEmailFromText(posting.text, posting.companyDomain) ?? (row?.contact_source === "lookup" ? row.contact_email : null);
  const address = knownEmail ? "known" : row?.contact_lookup?.state === "done" ? "none" : "lookup_possible";
  let humanOwned = false;
  if (deps.store) for (const mail of previous) humanOwned ||= await deps.store.personAnswered(mail.id);
  const possible = canAskCompanyFrom({
    posting,
    stopped: stop.stopped,
    address,
    suppressed: knownEmail ? await isSuppressed(knownEmail) : false,
    humanOwned,
    testToRealCompany: person.isTest,
  });
  if (!possible) return { state: "no" };
  if (address === "known") return { state: "can" };
  return { state: "checking", since: row?.contact_lookup?.state === "running" ? row.contact_lookup.startedAt : null };
}

/**
 * companyAsk, and for a posting whose hiring address is not known yet ("checking") its one paid lookup moved on:
 * settled when it ran, started when none did (within the day's money: postingAddress; when none can start, "no").
 * Ashley calls it for an agreement her reply holds, and the reply waits (ashleyAgent.ts CONTACT_CHECK_WAIT_MS from
 * that lookup's start) until the company mail went or the address was not found. The lookup runs only once they
 * agreed: she offers to see whether Harper can reach the company and, if it can, to ask (Shaun 12/7), so a "could
 * not reach them" is never a promise taken back (12/1 instead waited for the address before offering, after 4
 * candidates were told an unconditional offer could not be done, harper_incidents#152).
 */
export async function readyCompanyAsk(
  input: { postingUrl: string; personId: string },
  deps: { store?: Pick<ConversationStore, "personAnswered">; settings: AgentSettings; now?: Date },
): Promise<CompanyAsk> {
  const ask = await companyAsk(input, deps);
  if (ask.state !== "checking") return ask;
  const signal: InterestSignal = {
    personId: input.personId, postingUrl: input.postingUrl.trim(), companyName: "", postingTitle: "", question: null,
    summaryConsent: false, at: new Date().toISOString(), messageId: "",
  };
  const posting = await readCompanyPosting([signal]);
  if (!posting) return { state: "no" };
  const ctx: TickContext = {
    now: deps.now ?? new Date(), startedAt: Date.now(), settings: deps.settings, runId: null, configId: null,
    lookupsStarted: 0, memberSearches: 0,
  };
  const address = await postingAddress(posting, ctx, input.personId);
  const after = await companyAsk(input, deps);
  // No lookup can run (today's money is spent): nothing to wait for. One that failed to start (the provider) stays
  // "checking" and is started again on the next tick.
  return after.state === "checking" && !after.since && "waiting" in address && address.waiting === LOOKUP_NOT_TODAY
    ? { state: "no" } : after;
}
