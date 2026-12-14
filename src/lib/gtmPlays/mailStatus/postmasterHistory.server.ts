import "server-only";

import { feedbackIdHeaderOnAnyPath } from "@/lib/email/feedbackId";
import { HARPER_EMAIL_FROM } from "@/lib/email/send";
import { gtmWritesEnabled } from "../constants";
import { gtmRead, gtmWrite } from "../db.server";
import { postmasterPoster, resolvePostmasterUser } from "../agent/postmaster.server";
import { postmasterReaderOrder, type SpamPost } from "../agent/postmaster";
import { REPLY_WINDOW_DAYS } from "../agent/replies";
import { effectiveSenders, senderDomain } from "../agent/senders";
import { recentSenderAddresses } from "../agent/senders.server";
import { readAgentSettings } from "../agent/store.server";
import {
  domainStatus, fblRateSpecs, FIRST_READ_DAYS, listedFeedbackIds, mergeStats, noNumberDays, ourFeedbackIds, readMetricGroup,
  REREAD_DAYS, STATIC_GROUPS, syncRange, type DayRange, type DomainSync, type GroupRead, type IncomingStat,
  type MetricGroupName, type StoredStat,
} from "./postmasterHistory";

/**
 * Reads Google Postmaster for each sending domain and keeps the numbers (postmasterHistory.ts). Runs from the cron
 * (api/internal/email/postmaster-sync). Read only toward Google; writes only its two tables, and only where GTM writes
 * are on (GTM_PLAYS_WRITES=on: production), so a local server on the production database reads and writes nothing.
 * Never throws: a missing setup step, a refused filter or a failed write is kept in gmail_postmaster_syncs and returned.
 */

const MISSING_TABLE = "42P01";
/** The whole run, under the route's 300 s; a sign-in and each Google call have their own limits. */
const RUN_MS = 240_000;
const SIGN_IN_MS = 20_000;
const REQUEST_MS = 20_000;

/** A domain and the Workspace users to read it as, in the order to try (postmasterReaderOrder). */
type Reader = { domain: string; users: string[] };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error ?? "unknown error"));
const addressOf = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();

/**
 * The domains read and the Workspace user each is read as: every domain /ops 메일 현황 reads (the GTM mailboxes and
 * the addresses that sent lately, one per domain, as there), and Harper's product domain even without a GTM mailbox.
 */
async function postmasterReaders(): Promise<Reader[]> {
  let emails: string[] = [];
  try {
    const settings = await readAgentSettings();
    const recent = await recentSenderAddresses(REPLY_WINDOW_DAYS);
    emails = [...new Set([...effectiveSenders(settings).map((sender) => sender.email), ...recent])]
      .map((email) => email.trim().toLowerCase()).filter(Boolean);
  } catch (error) {
    console.warn("[postmaster-sync] sender list not read", errorText(error).slice(0, 300));
  }
  // Every mailbox of a domain is a possible reader (Shaun 12/14, J): tried in turn until one has access, the one that
  // read it last first (as /ops, postmaster.server.ts readDomainGmailSpam).
  const byDomain = new Map<string, string[]>();
  for (const email of emails) {
    const domain = senderDomain(email);
    if (domain) byDomain.set(domain, [...(byDomain.get(domain) ?? []), email]);
  }
  const product = addressOf(HARPER_EMAIL_FROM);
  if (!byDomain.has(senderDomain(product))) byDomain.set(senderDomain(product), [product]);
  const remembered = await lastReaders();
  return [...byDomain.entries()].flatMap(([domain, list]) => {
    const users = [...new Set(postmasterReaderOrder(list, remembered.get(domain))
      .map((email) => resolvePostmasterUser(email)?.user).filter((user): user is string => Boolean(user)))];
    return users.length ? [{ domain, users }] : [];
  });
}

/** The account that read each domain last time it worked (the sync log), tried first. Empty when it cannot be read. */
async function lastReaders(): Promise<Map<string, string>> {
  try {
    const rows = await gtmRead((sql) => sql<Array<{ domain: string; reader: string | null }>>`
      select distinct on (domain) domain, reader from public.gmail_postmaster_syncs
      where status in ('ok', 'partial') and reader is not null
      order by domain, started_at desc
    `);
    return new Map(rows.filter((row) => row.reader).map((row) => [row.domain, String(row.reader).toLowerCase()]));
  } catch (error) {
    console.warn("[postmaster-sync] last readers not read", errorText(error).slice(0, 300));
    return new Map();
  }
}

/** Domains that already have rows: their first read covers FIRST_READ_DAYS, the rest REREAD_DAYS. */
async function domainsWithRows(domains: string[]): Promise<Set<string> | "missing"> {
  try {
    const rows = await gtmRead((sql) => sql<Array<{ domain: string }>>`
      select distinct domain from public.gmail_postmaster_stats where domain = any(${domains}::text[])
    `);
    return new Set(rows.map((row) => row.domain));
  } catch (error) {
    if ((error as { code?: string }).code === MISSING_TABLE) return "missing";
    throw error;
  }
}

export type PostmasterSync = { written: boolean; reason?: string; domains: DomainSync[] };

export async function syncPostmasterHistory(opts: { now?: Date; days?: number; dryRun?: boolean } = {}): Promise<PostmasterSync> {
  const now = opts.now ?? new Date();
  const deadline = Date.now() + RUN_MS;
  const readers = await postmasterReaders();
  let known: Set<string>;
  try {
    const found = await domainsWithRows(readers.map((reader) => reader.domain));
    if (found === "missing" && !opts.dryRun) return { written: false, reason: "not_migrated", domains: [] };
    known = found === "missing" ? new Set() : found;
  } catch (error) {
    return { written: false, reason: `database: ${errorText(error).slice(0, 300)}`, domains: [] };
  }
  const write = !opts.dryRun && gtmWritesEnabled();
  const domains = await Promise.all(readers.map((reader) => syncDomain(reader, {
    now, deadline, write, days: opts.days ?? (known.has(reader.domain) ? REREAD_DAYS : FIRST_READ_DAYS),
  })));
  for (const result of domains) {
    console.info("[postmaster-sync]", JSON.stringify({ domain: result.domain, status: result.status, rows: result.rowsWritten, detail: result.detail }));
  }
  return { written: write, ...(write ? {} : { reason: opts.dryRun ? "dry_run" : "writes_off" }), domains };
}

const summary = (read: GroupRead) => ({
  status: read.status, rows: read.rows.length, requests: read.requests, ...(read.error ? { error: read.error } : {}),
});

async function syncDomain(reader: Reader, opts: { now: Date; deadline: number; write: boolean; days: number }): Promise<DomainSync> {
  const startedAt = new Date().toISOString();
  let range = syncRange(opts.now, opts.days);
  const result: DomainSync = { domain: reader.domain, user: reader.users[0] ?? "", status: "error", range, groups: {}, rowsWritten: 0 };
  // Each account in turn until one may read the domain (Shaun 12/14, J): a missing setup step for one (no access,
  // 403) tries the next; any other failure ends the read, as another account would fail the same way.
  const refused: string[] = [];
  let found: { post: SpamPost; spam: GroupRead } | null = null;
  for (const user of reader.users) {
    result.user = user;
    const poster = await postmasterPoster(user, reader.domain, { signal: AbortSignal.timeout(SIGN_IN_MS), requestTimeoutMs: REQUEST_MS });
    if ("reason" in poster) {
      result.status = poster.status;
      result.detail = poster.reason;
      if (poster.status === "setup") { refused.push(`${user}: ${poster.reason}`); continue; }
      break;
    }
    let spam = await readMetricGroup(poster.post, STATIC_GROUPS.spam, range, { deadline: opts.deadline });
    // A first read's long range refused (Google keeps about 120 days): the usual days instead, so the domain still starts.
    if (spam.status === "error" && opts.days > REREAD_DAYS) {
      range = syncRange(opts.now, REREAD_DAYS);
      result.range = range;
      spam = await readMetricGroup(poster.post, STATIC_GROUPS.spam, range, { deadline: opts.deadline });
    }
    if (spam.status === "setup") {
      result.status = "setup";
      result.detail = spam.error;
      refused.push(`${user}: ${spam.error ?? "setup"}`);
      result.groups.spam = summary(spam);
      continue;
    }
    found = { post: poster.post, spam };
    break;
  }
  if (!found) {
    if (refused.length > 1) result.detail = `메일함 ${refused.length}개 모두 읽지 못했어요 · ${refused.join(" | ")}`.slice(0, 1000);
    if (opts.write) await saveSync(result, startedAt).catch((error) => { result.detail = `${result.detail} · 기록 실패: ${errorText(error).slice(0, 200)}`; });
    return result;
  }
  const poster = { post: found.post };
  const { spam } = found;
  const rows: IncomingStat[] = [];
  rows.push(...spam.rows);
  if (spam.status === "ok") rows.push(...noNumberDays(range, spam.rows));
  result.groups.spam = summary(spam);
  for (const name of ["delivery", "auth", "fbl_ids"] as const satisfies readonly MetricGroupName[]) {
    const read = await readMetricGroup(poster.post, STATIC_GROUPS[name], range, { deadline: opts.deadline });
    rows.push(...read.rows);
    result.groups[name] = summary(read);
  }
  // The values Google listed, and ours while the header is on (a value Google does not list may still have a rate).
  const specs = fblRateSpecs([...listedFeedbackIds(rows), ...(feedbackIdHeaderOnAnyPath() ? ourFeedbackIds() : [])]);
  if (specs.length) {
    const read = await readMetricGroup(poster.post, specs, range, { deadline: opts.deadline });
    rows.push(...read.rows);
    result.groups.fbl_rates = summary(read);
  } else {
    result.groups.fbl_rates = { status: "ok", rows: 0, requests: 0 };
  }
  result.status = domainStatus(result.groups);
  const failed = Object.entries(result.groups).filter(([, group]) => group?.status !== "ok").map(([name, group]) => `${name}: ${group?.error ?? group?.status}`);
  if (failed.length) result.detail = failed.join(" | ").slice(0, 1000);
  if (!opts.write) return result;
  try {
    result.rowsWritten = await saveStats(reader.domain, range, rows, opts.now.toISOString());
  } catch (error) {
    result.status = "error";
    result.detail = `저장 실패: ${errorText(error).slice(0, 300)}${result.detail ? ` | ${result.detail}` : ""}`;
  }
  await saveSync(result, startedAt).catch((error) => console.error("[postmaster-sync] sync log not kept", errorText(error).slice(0, 300)));
  return result;
}

type StoredRow = Omit<StoredStat, "first_read_at" | "number_at" | "read_at" | "value"> & {
  value: number | string | null;
  first_read_at: Date | string;
  number_at: Date | string | null;
  read_at: Date | string;
};

const iso = (value: Date | string) => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

/** One domain's rows in one transaction, one sync per domain at a time. The rows written. */
async function saveStats(domain: string, range: DayRange, rows: IncomingStat[], nowIso: string): Promise<number> {
  if (!rows.length) return 0;
  return gtmWrite(async (sql) => {
    await sql`set local statement_timeout = '20s'`;
    await sql`select pg_advisory_xact_lock(hashtext(${`gmail_postmaster_stats:${domain}`}))`;
    const stored = await sql<StoredRow[]>`
      select domain, to_char(day, 'YYYY-MM-DD') as day, metric, key, value, value_list, first_read_at, number_at, read_at, history
      from public.gmail_postmaster_stats
      where domain = ${domain} and day between ${range.from}::date and ${range.to}::date
    `;
    const merged = mergeStats(domain, stored.map((row) => ({
      ...row,
      value: row.value === null ? null : Number(row.value),
      value_list: row.value_list ?? null,
      first_read_at: iso(row.first_read_at),
      number_at: row.number_at ? iso(row.number_at) : null,
      read_at: iso(row.read_at),
      history: Array.isArray(row.history) ? row.history : [],
    })), rows, nowIso);
    if (!merged.length) return 0;
    await sql`
      insert into public.gmail_postmaster_stats as s
        (domain, day, metric, key, value, value_list, first_read_at, number_at, read_at, history)
      select r.domain, r.day, r.metric, r.key, r.value, r.value_list, r.first_read_at, r.number_at, r.read_at, r.history
      from jsonb_to_recordset(${sql.json(merged)}::jsonb) as r(
        domain text, day date, metric text, key text, value double precision, value_list text[],
        first_read_at timestamptz, number_at timestamptz, read_at timestamptz, history jsonb)
      on conflict (domain, metric, key, day) do update set
        value = excluded.value, value_list = excluded.value_list, first_read_at = excluded.first_read_at,
        number_at = excluded.number_at, read_at = excluded.read_at, history = excluded.history
    `;
    return merged.length;
  });
}

async function saveSync(result: DomainSync, startedAt: string): Promise<void> {
  await gtmWrite((sql) => sql`
    insert into public.gmail_postmaster_syncs (domain, reader, started_at, finished_at, from_day, to_day, status, groups, rows_written, detail)
    values (${result.domain}, ${result.user}, ${startedAt}::timestamptz, now(), ${result.range?.from ?? null}::date,
      ${result.range?.to ?? null}::date, ${result.status}, ${sql.json(result.groups)}::jsonb, ${result.rowsWritten}, ${result.detail ?? null})
  `);
}
