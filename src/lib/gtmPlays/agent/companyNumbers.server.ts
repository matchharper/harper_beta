import "server-only";

import { ASHLEY_CANDIDATE_KEY } from "@/lib/org/agent/externalSourcing";
import { gtmRead, type GtmReadSql } from "../db.server";
import { gtmCompanyInviteRoleId } from "../companyInviteRole";
import { REACTED_STAGES } from "../outreachFunnel";
import { AGENT_PEOPLE_MAX } from "./funnel";
import { COMPANY_CHANNELS } from "./channels";
import {
  sourcingWayOf, tallyCompanyNumbers, tallySourcing, type CompanyNumbers, type CompanyNumbersInput, type CompanyPostingRef,
  type SourcingNumbers,
} from "./companyNumbers";
import { kstClock } from "./people";
import { GOAL_SEARCHES } from "./signals";
import { resolveAgentPeriod, type AgentPeriod, type AgentPeriodInput } from "./period";
import type { AgentPostingKind } from "./types";

/**
 * #5 수치 · 회사 against the tables (the counting is agent/companyNumbers.ts), read only. The people are 수치 · 후보's
 * (views.server.ts funnelPeriod: found on the period's KST days, test people only when asked; the screen never asks)
 * who were mailed, and everything else is read for them only (Shaun 11/22: every number here is part of the candidate
 * numbers):
 *   - their first mail's postings (gtm_agent_people.postings, as 관심·지원 and 회사 연결 read them), a customer Role's
 *     workspace (company_roles) naming the customer;
 *   - company mails about them (gtm_mails audience company: the agent_person_id and company_mail.newPersonIds), with
 *     the button page on screen (first_opened_at), the company's reply (an inbound mail hanging on it), the sign-up from
 *     it (claimed_at) and delivery / opt-out;
 *   - the company's words passed on (gtm_agent_relays of a company mail, its relay mail to the candidate sent);
 *   - connection requests on their nameless 외부 후보 cards (external_intro_requests → external_candidates person_key),
 *     connected when the candidate confirmed one;
 *   - per customer Role, their Harper account's (the account their mail claimed) recommendation stage, the company's
 *     request and the connection (company_intro_candidates) and agent_contact_messages (not cancelled).
 * A table missing before its migration counts as empty.
 *
 * 회사 소싱 (readSourcing) is read apart: its rows are the hiring posts themselves (gtm_agent_people giver_kind
 * hiring_leader, found in the period), not the candidates.
 */

const MISSING = new Set(["42P01", "42703"]);
const isMissing = (error: unknown) => MISSING.has(String((error as { code?: string })?.code ?? ""));
const UUID_RE = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const POSTING_KINDS = new Set<string>(["external", "customer"] satisfies AgentPostingKind[]);

export type AgentCompanyNumbers = CompanyNumbers & {
  /** 회사 소싱: the companies found by their hiring posts (agent/companyNumbers.ts tallySourcing). */
  sourcing: SourcingNumbers;
  period: AgentPeriod;
  /** false: the #5 tables are not there yet. */
  available: boolean;
};

/** A read whose table may not exist yet (before its migration): nothing then. */
async function optional<T>(run: (sql: GtmReadSql) => Promise<T[]>): Promise<T[]> {
  try {
    return await gtmRead(run);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

type PostingJson = { kind?: string | null; roleId?: string | null; url?: string | null; companyName?: string | null };

/**
 * A sourced company mail, as the company step writes it (agent/companyMail.ts, 11/23): a gtm_mails row of campaign
 * agent, audience company, whose company_mail.channel is company_post, about the hiring post's row
 * (company_mail.sourcedPersonId; the first mail's agent_person_id too). The first mail (S0) and the ones in its thread.
 */
const SOURCED_CHANNEL: (typeof COMPANY_CHANNELS)[number] = "company_post";

/**
 * 회사 소싱's rows: every hiring post found in the period (gtm_agent_people giver_kind hiring_leader; test rows only when
 * asked), with how it was found (its "found" event's note, agent/companyNumbers.ts sourcingWayOf), why the company step
 * left it out (skip_reason, agent/companySourcing.ts SOURCING_SKIP), its sourced company mails, whether the company
 * asked for a candidate (an 외부 후보 card made from one of those mails, or Harper's own request on the Role the mail
 * made, as the 하퍼 밖 회사 table reads it) and every spend log row of it.
 */
async function readSourcing(period: AgentPeriod, includeTest: boolean): Promise<SourcingNumbers> {
  const rows = await optional((sql) => sql<Array<{ person_id: string; found_note: string | null; skip_reason: string | null; cost_usd: string | number }>>`
    select p.id::text as person_id, nullif(trim(p.skip_reason), '') as skip_reason,
      (select e.value ->> 'note' from jsonb_array_elements(case when jsonb_typeof(p.events) = 'array' then p.events else '[]'::jsonb end) e(value)
        where e.value ->> 'kind' = 'found' order by e.value ->> 'at' limit 1) as found_note,
      (select coalesce(sum(s.usd), 0) from public.gtm_agent_spend s where s.person_id = p.id) as cost_usd
    from public.gtm_agent_people p
    where p.giver_kind = 'hiring_leader'
      and (p.created_at at time zone 'Asia/Seoul')::date between ${period.from}::date and ${period.to}::date
      and (${includeTest} or not p.is_test)
    limit ${AGENT_PEOPLE_MAX}
  `);
  // The company search's own cost (its runs' signal_cost_<id>, by the run's day, as 수치 · 후보 reads a search's).
  const keys = GOAL_SEARCHES.filter((item) => item.channel === SOURCED_CHANNEL).map((item) => `signal_cost_${item.id}`);
  const [search] = await optional((sql) => sql<Array<{ usd: string | number }>>`
    select coalesce(sum(c.value::numeric), 0) as usd
    from public.gtm_agent_runs r cross join lateral jsonb_each_text(case when jsonb_typeof(r.counts) = 'object' then r.counts else '{}'::jsonb end) c(key, value)
    where r.run_date between ${period.from}::date and ${period.to}::date and c.key = any(${keys}::text[])
      and c.value ~ '^[0-9.]+$' and (${includeTest} or not r.is_test)
  `);
  const searchCostUsd = Number(search?.usd) || 0;
  if (!rows.length) return tallySourcing([], { searchCostUsd });
  const ids = rows.map((row) => row.person_id);
  const mails = await optional((sql) => sql<Array<{
    id: string; person_id: string; clicked: boolean; signed_up: boolean; replied: boolean; delivery_status: string | null;
    unsubscribed: boolean; workspace_id: string | null;
  }>>`
    select m.id::text as id, coalesce(nullif(m.company_mail ->> 'sourcedPersonId', ''), m.agent_person_id::text) as person_id,
      m.first_opened_at is not null as clicked,
      m.claimed_at is not null as signed_up, m.delivery_status, m.unsubscribed_at is not null as unsubscribed,
      m.company_workspace_id::text as workspace_id,
      exists (select 1 from public.gtm_agent_messages r
        where r.root_mail_id = m.id and r.direction = 'inbound' and r.author = 'counterpart') as replied
    from public.gtm_mails m
    where m.campaign = 'agent' and m.audience = 'company' and m.status in ('sending', 'sent')
      and m.company_mail ->> 'channel' = ${SOURCED_CHANNEL}
      and coalesce(nullif(m.company_mail ->> 'sourcedPersonId', ''), m.agent_person_id::text) = any(${ids}::text[])
  `);
  const mailIds = mails.map((mail) => mail.id);
  const inviteRoles = mails.flatMap((mail) => (mail.workspace_id ? [{ mailId: mail.id, roleId: gtmCompanyInviteRoleId(mail.id, mail.workspace_id) }] : []));
  const [cards, memberCards] = await Promise.all([
    mailIds.length ? optional((sql) => sql<Array<{ mail_id: string; connected: boolean }>>`
      select c.screen ->> 'gtmMailId' as mail_id, bool_or(ir.status = 'connected') as connected
      from public.external_intro_requests ir join public.external_candidates c on c.id = ir.external_candidate_id
      where c.screen ->> 'gtmMailId' = any(${mailIds}::text[]) and ir.status <> 'cancelled'
      group by 1
    `) : Promise.resolve([]),
    inviteRoles.length ? optional((sql) => sql<Array<{ role_id: string; connected: boolean }>>`
      select c.role_id::text as role_id, bool_or(c.status = 'connected' or c.connected_at is not null) as connected
      from public.company_intro_candidates c
      where c.role_id = any(${inviteRoles.map((item) => item.roleId)}::uuid[]) and c.requested_at is not null
      group by 1
    `) : Promise.resolve([]),
  ]);
  // Each mail's requests: on an 외부 후보 card made from it, or on the Role it made once the company joined.
  const asked = new Map<string, { connected: boolean }>();
  const mark = (mailId: string | undefined, connected: boolean) => {
    if (!mailId) return;
    asked.set(mailId, { connected: Boolean(asked.get(mailId)?.connected) || connected });
  };
  for (const card of cards) mark(card.mail_id, Boolean(card.connected));
  const mailOfRole = new Map(inviteRoles.map((item) => [item.roleId, item.mailId]));
  for (const card of memberCards) mark(mailOfRole.get(card.role_id), Boolean(card.connected));
  return tallySourcing(rows.map((row) => {
    const own = mails.filter((mail) => mail.person_id === row.person_id);
    return {
      personId: row.person_id, way: sourcingWayOf(row.found_note), skipReason: row.skip_reason ?? null,
      mails: own.map((mail) => ({
        clicked: Boolean(mail.clicked), signedUp: Boolean(mail.signed_up), replied: Boolean(mail.replied),
        deliveryStatus: mail.delivery_status ?? null, unsubscribed: Boolean(mail.unsubscribed),
      })),
      companyRequested: own.some((mail) => asked.has(mail.id)),
      connected: own.some((mail) => asked.get(mail.id)?.connected),
      costUsd: Number(row.cost_usd) || 0,
    };
  }), { searchCostUsd });
}

export async function agentCompanyNumbers(args: AgentPeriodInput & { includeTest: boolean }): Promise<AgentCompanyNumbers> {
  const period = resolveAgentPeriod(args, kstClock(new Date()).day);
  const sourcing = await readSourcing(period, args.includeTest);
  const empty = (available: boolean): AgentCompanyNumbers => ({
    ...tallyCompanyNumbers({ people: [], companyMails: [], relays: [], introRequests: [], harper: [] }), sourcing, period, available,
  });
  type PersonRow = { person_id: string; postings: PostingJson[] | null; talent_id: string | null };
  let people: PersonRow[];
  try {
    people = await gtmRead((sql) => sql<PersonRow[]>`
      -- 수치 · 후보's people (the same predicate as views.server.ts funnelPeriod) who were mailed: nothing else can lead
      -- to a company. Their Harper account is the one their mail claimed (as 가입 reads it).
      select p.id::text as person_id,
        case when jsonb_typeof(p.postings) = 'array' then p.postings else '[]'::jsonb end as postings,
        coalesce(m.claimed_talent_id, mf.claimed_talent_id)::text as talent_id
      from public.gtm_agent_people p
      left join public.gtm_mails m on m.id = p.mail_id
      left join public.gtm_mails mf on mf.id = p.followup_mail_id
      where (p.created_at at time zone 'Asia/Seoul')::date between ${period.from}::date and ${period.to}::date
        and (${args.includeTest} or not p.is_test) and p.sent_at is not null
      limit ${AGENT_PEOPLE_MAX}
    `);
  } catch (error) {
    if (isMissing(error)) return empty(false);
    throw error;
  }
  if (!people.length) return empty(true);
  const ids = people.map((row) => row.person_id);
  const customerRoles = [...new Set(people.flatMap((row) => (row.postings ?? [])
    .filter((posting) => posting.kind === "customer" && new RegExp(UUID_RE, "i").test(String(posting.roleId ?? "")))
    .map((posting) => String(posting.roleId))))];

  const [workspaces, mails, relays, introRequests, harper] = await Promise.all([
    customerRoles.length ? optional((sql) => sql<Array<{ role_id: string; workspace_id: string | null; workspace_name: string | null }>>`
      select r.role_id::text as role_id, r.company_workspace_id::text as workspace_id, w.company_name as workspace_name
      from public.company_roles r left join public.company_workspace w on w.company_workspace_id = r.company_workspace_id
      where r.role_id = any(${customerRoles}::uuid[])
    `) : Promise.resolve([]),
    optional((sql) => sql<Array<{
      id: string; company_name: string | null; person_id: string | null; new_ids: unknown; clicked: boolean; replied: boolean;
      signed_up: boolean; delivery_status: string | null; unsubscribed: boolean; workspace_id: string | null;
    }>>`
      -- Company mails that went out (or may have: sending, as the one-mail-a-day rule counts them), about our people.
      select m.id::text as id, m.company_name, m.agent_person_id::text as person_id,
        case when jsonb_typeof(m.company_mail -> 'newPersonIds') = 'array' then m.company_mail -> 'newPersonIds' else '[]'::jsonb end as new_ids,
        m.first_opened_at is not null as clicked, m.claimed_at is not null as signed_up, m.delivery_status,
        m.unsubscribed_at is not null as unsubscribed, m.company_workspace_id::text as workspace_id,
        exists (select 1 from public.gtm_agent_messages r
          where r.root_mail_id = m.id and r.direction = 'inbound' and r.author = 'counterpart') as replied
      from public.gtm_mails m
      where m.campaign = 'agent' and m.audience = 'company' and m.status in ('sending', 'sent')
        -- A thread's nudge (askFollowup.ts) is not a mail about them of its own: a reply to it is the followed mail's.
        and coalesce(m.company_mail ->> 'variant', '') <> 'nudge'
        and (m.agent_person_id = any(${ids}::uuid[])
          or (jsonb_typeof(m.company_mail -> 'newPersonIds') = 'array' and (m.company_mail -> 'newPersonIds') ?| ${ids}::text[]))
    `),
    optional((sql) => sql<Array<{ person_id: string; company_name: string | null }>>`
      -- A relay row is claimed before its mail goes: only one whose mail to the candidate was sent is "passed on". A row
      -- without the company's mail is a connection request told (counted under 회사가 연결 요청). A candidate already on
      -- Harper gets the company's answer in their Harper chat, not by mail (Shaun 11/22 16:15): that pair is marked joined
      -- first and candidate_noted_at when the words were written there (ashleyAgent.ts joinedReply), so its
      -- candidate_noted_at is at or after its joined_noted_at; a candidate not on Harper is noted before they join.
      select r.person_id::text as person_id, cm.company_name
      from public.gtm_agent_relays r join public.gtm_mails cm on cm.id = r.company_mail_id
      where r.person_id = any(${ids}::uuid[]) and r.inbound_message_id is not null
        and (exists (select 1 from public.gtm_agent_messages o
            where o.answers_message_id = r.inbound_message_id and o.direction = 'outbound' and o.counterpart_kind = 'candidate'
              and o.send_status = 'sent')
          or (r.kind = 'answer' and r.joined_noted_at is not null and r.candidate_noted_at >= r.joined_noted_at))
    `),
    optional((sql) => sql<Array<{ person_key: string; company_name: string | null; connected: boolean }>>`
      -- The company's request on one of Ashley's 외부 후보 cards (person_key gtm:<person id>, made from the company mail
      -- in its screen); one the company withdrew by passing before it went (cancelled) is not counted. Connected: the
      -- candidate confirmed it (externalInvite.server.ts sets status connected).
      select c.person_key, cm.company_name, ir.status = 'connected' as connected
      from public.external_intro_requests ir
      join public.external_candidates c on c.id = ir.external_candidate_id
      join public.gtm_mails cm on cm.id::text = c.screen ->> 'gtmMailId' and cm.audience = 'company'
      where c.person_key = any(${ids.map((id) => `${ASHLEY_CANDIDATE_KEY}${id}`)}::text[]) and ir.status <> 'cancelled'
    `),
    customerRoles.length ? optional((sql) => sql<Array<{
      person_id: string; talent_id: string; role_id: string; interested: boolean; connected: boolean; told: boolean;
      answered: boolean; company_requested: boolean; to_company: number; to_talent: number;
    }>>`
      -- Per person and customer Role their mail carried: their Harper account (the one their mail claimed, as 관심·지원 and
      -- 회사 연결 read it) on that Role.
      with pairs as (
        select distinct p.id as person_id, coalesce(m.claimed_talent_id, mf.claimed_talent_id) as talent_id, (e ->> 'roleId')::uuid as role_id
        from public.gtm_agent_people p
        left join public.gtm_mails m on m.id = p.mail_id
        left join public.gtm_mails mf on mf.id = p.followup_mail_id
        cross join lateral jsonb_array_elements(case when jsonb_typeof(p.postings) = 'array' then p.postings else '[]'::jsonb end) e
        where p.id = any(${ids}::uuid[]) and e ->> 'kind' = 'customer' and e ->> 'roleId' ~* ${UUID_RE}
          and coalesce(m.claimed_talent_id, mf.claimed_talent_id) is not null
      )
      select x.person_id::text as person_id, x.talent_id::text as talent_id, x.role_id::text as role_id,
        exists (select 1 from public.talent_opportunity_recommendation rec
          where rec.talent_id = x.talent_id and rec.role_id = x.role_id and rec.saved_stage = any(${[...REACTED_STAGES]}::text[])) as interested,
        exists (select 1 from public.company_intro_candidates c
          where c.talent_id = x.talent_id and c.role_id = x.role_id and (c.status = 'connected' or c.connected_at is not null)) as connected,
        -- 회사가 연결 요청: the company asked to connect on Harper (whatever came of it).
        exists (select 1 from public.company_intro_candidates c
          where c.talent_id = x.talent_id and c.role_id = x.role_id and c.requested_at is not null) as company_requested,
        -- 회사에 알린 후보: a thread the candidate's side started to the company; 회사 답: the company wrote back in one.
        exists (select 1 from public.agent_contact_messages a
          where a.talent_id = x.talent_id and a.role_id = x.role_id and a.id = a.root_id and a.direction = 'to_company'
            and a.cancelled_at is null) as told,
        exists (select 1 from public.agent_contact_messages a
          join public.agent_contact_messages root on root.id = a.root_id and root.direction = 'to_company' and root.cancelled_at is null
          where a.talent_id = x.talent_id and a.role_id = x.role_id and a.direction = 'to_talent' and a.cancelled_at is null) as answered,
        (select count(*)::int from public.agent_contact_messages a
          where a.talent_id = x.talent_id and a.role_id = x.role_id and a.direction = 'to_company' and a.cancelled_at is null) as to_company,
        (select count(*)::int from public.agent_contact_messages a
          where a.talent_id = x.talent_id and a.role_id = x.role_id and a.direction = 'to_talent' and a.cancelled_at is null) as to_talent
      from pairs x
    `) : Promise.resolve([]),
  ]);

  // The other way a company that signed up from its mail asks for a candidate (Shaun 11/22 17:02: whoever joins first):
  // once the candidate is a Harper member, the request is Harper's own, on the Role the company mail made
  // (companyInviteRole.ts gtmCompanyInviteRoleId; the candidate's card there is company_intro_candidates). That happens
  // when the candidate joined before the company asked (the joined link mail, then the company's request on Harper) or
  // before Ashley passed the company's 외부 후보 request on (ashleyMember.server.ts: it goes on as a member request).
  // Both count as 회사가 연결 요청 / 회사 연결 like the 외부 후보 request, once per candidate and company.
  const talentOf = new Map(people.filter((row) => row.talent_id).map((row) => [row.person_id, row.talent_id as string]));
  const mailPeople = (row: (typeof mails)[number]) => [
    ...(Array.isArray(row.new_ids) ? row.new_ids.map(String) : []), ...(row.person_id ? [row.person_id] : []),
  ];
  const memberAsks = mails.flatMap((row) => (row.workspace_id ? mailPeople(row).flatMap((personId) => {
    const talentId = talentOf.get(personId);
    return talentId ? [{ personId, talentId, roleId: gtmCompanyInviteRoleId(row.id, row.workspace_id as string), companyName: row.company_name ?? "" }] : [];
  }) : []));
  const memberCards = memberAsks.length ? await optional((sql) => sql<Array<{ role_id: string; talent_id: string; connected: boolean }>>`
    select c.role_id::text as role_id, c.talent_id::text as talent_id,
      bool_or(c.status = 'connected' or c.connected_at is not null) as connected
    from public.company_intro_candidates c
    where c.role_id = any(${[...new Set(memberAsks.map((ask) => ask.roleId))]}::uuid[])
      and c.talent_id = any(${[...new Set(memberAsks.map((ask) => ask.talentId))]}::uuid[])
      and c.requested_at is not null
    group by 1, 2
  `) : [];
  const cardOf = new Map(memberCards.map((row) => [`${row.role_id}|${row.talent_id}`, row]));

  const workspaceOf = new Map(workspaces.map((row) => [row.role_id, row]));
  const refs = (postings: readonly PostingJson[]): CompanyPostingRef[] => postings.flatMap((posting) => {
    if (!POSTING_KINDS.has(String(posting.kind))) return [];
    const workspace = posting.kind === "customer" && posting.roleId ? workspaceOf.get(String(posting.roleId)) : undefined;
    return [{
      kind: posting.kind as AgentPostingKind, roleId: posting.roleId ?? null, url: posting.url ?? null,
      companyName: String(posting.companyName ?? "").trim(),
      workspaceId: workspace?.workspace_id ?? null, workspaceName: workspace?.workspace_name ?? null,
    }];
  });
  const input: CompanyNumbersInput = {
    people: people.map((row) => ({ personId: row.person_id, postings: refs(row.postings ?? []) })),
    companyMails: mails.map((row) => ({
      id: row.id, companyName: row.company_name ?? "",
      personIds: mailPeople(row),
      clicked: Boolean(row.clicked), replied: Boolean(row.replied), signedUp: Boolean(row.signed_up),
      deliveryStatus: row.delivery_status ?? null, unsubscribed: Boolean(row.unsubscribed),
    })),
    relays: relays.map((row) => ({ personId: row.person_id, companyName: row.company_name ?? "" })),
    introRequests: [
      ...introRequests.map((row) => ({
        personId: row.person_key.slice(ASHLEY_CANDIDATE_KEY.length), companyName: row.company_name ?? "", connected: Boolean(row.connected),
      })),
      ...memberAsks.flatMap((ask) => {
        const card = cardOf.get(`${ask.roleId}|${ask.talentId}`);
        return card ? [{ personId: ask.personId, companyName: ask.companyName, connected: Boolean(card.connected) }] : [];
      }),
    ],
    harper: harper.map((row) => ({
      personId: row.person_id, talentId: row.talent_id, roleId: row.role_id, interested: Boolean(row.interested),
      told: Boolean(row.told), answered: Boolean(row.answered), companyRequested: Boolean(row.company_requested),
      connected: Boolean(row.connected),
      toCompany: Number(row.to_company ?? 0), toTalent: Number(row.to_talent ?? 0),
    })),
  };
  return { ...tallyCompanyNumbers(input), sourcing, period, available: true };
}
