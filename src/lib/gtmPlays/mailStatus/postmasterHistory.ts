import { FEEDBACK_SENDER_ID, MAIL_KINDS } from "@/lib/email/feedbackId";
import { nextPageToken, setupStepMissing, type SpamPost } from "../agent/postmaster";

/**
 * Gmail's own numbers for each sending domain, kept day by day (public.gmail_postmaster_stats), so a question about
 * Gmail spam can be answered from the database at any time (Shaun 12/7) instead of from /ops, which reads Google live
 * and keeps nothing. A cron (api/internal/email/postmaster-sync) reads Google Postmaster Tools (API v2,
 * domainStats:query, DAILY) twice a day and keeps:
 *
 *   spam_rate             Gmail's spam rate (user-reported spam / mail that reached the inbox of active users).
 *   fbl_ids               The Feedback-ID values Google lists for the day (Feedback Loop, From: domain).
 *   fbl_spam_rate         A Feedback-ID value's spam rate (key: the value, e.g. gtm-first, career, harper).
 *   delivery_error_rate   Mail Gmail refused or deferred (key: '' all, reject, temp_fail, or type:reason).
 *   delivery_error_count  The same errors as a count (key: ''), a sense of the day's volume.
 *   auth_success_rate     SPF, DKIM and DMARC pass rates (key: spf, dkim, dmarc).
 *
 * A day Google gave no spam rate for, in a read that succeeded, is kept as a row with no value: "no number" (too
 * little Gmail mail that day, or not out yet), which is not 0% and not "never read". A number is never erased by a
 * later read without one; a number Google changes is replaced and the old one goes to `history`. Pure here; the reads
 * and writes are postmasterHistory.server.ts.
 */

export type StoredMetric =
  | "spam_rate"
  | "fbl_ids"
  | "fbl_spam_rate"
  | "delivery_error_rate"
  | "delivery_error_count"
  | "auth_success_rate";

/** One value asked of Google: where it is kept (metric, key) and how it is asked (standard metric, filter). */
export type MetricSpec = { metric: StoredMetric; key: string; standardMetric: string; filter?: string; list?: boolean };

export type MetricGroupName = "spam" | "delivery" | "auth" | "fbl_ids" | "fbl_rates";

/** Google's rejection reasons per error type (Postmaster v2 StandardMetric DELIVERY_ERROR_*). */
export const REJECT_REASONS = [
  "bad_attachment", "bad_or_missing_ptr_record", "ip_in_rbls", "low_domain_reputation", "low_ip_reputation",
  "spammy_content", "stamp_policy_error", "other",
] as const;
export const TEMP_FAIL_REASONS = ["anomalous_traffic_pattern", "other"] as const;

/** Days read back each time (Google revises recent days), and on a domain's first read. */
export const REREAD_DAYS = 14;
export const FIRST_READ_DAYS = 120;
/** Metric definitions per request and pages per request read at most. */
export const DEFINITIONS_PER_REQUEST = 10;
export const MAX_PAGES = 12;
/** Feedback-ID values whose spam rate is read per domain at most. */
export const MAX_FBL_IDS = 40;
/** Earlier values kept per row. */
export const HISTORY_MAX = 50;

const quoted = (value: string) => `"${value}"`;

/** The groups read for every domain, each its own requests, so one refused filter cannot cost the others. */
export const STATIC_GROUPS: Record<Exclude<MetricGroupName, "fbl_rates">, MetricSpec[]> = {
  // Alone, so the number /ops already shows is kept even when a newer filter below is refused.
  spam: [{ metric: "spam_rate", key: "", standardMetric: "SPAM_RATE" }],
  delivery: [
    { metric: "delivery_error_rate", key: "", standardMetric: "DELIVERY_ERROR_RATE" },
    { metric: "delivery_error_count", key: "", standardMetric: "DELIVERY_ERROR_COUNT" },
    ...(["reject", "temp_fail"] as const).map((type) => ({
      metric: "delivery_error_rate" as const, key: type, standardMetric: "DELIVERY_ERROR_RATE", filter: `error_type = ${quoted(type)}`,
    })),
    ...REJECT_REASONS.map((reason) => ({
      metric: "delivery_error_rate" as const, key: `reject:${reason}`, standardMetric: "DELIVERY_ERROR_RATE",
      filter: `error_type = ${quoted("reject")} AND error_reason = ${quoted(reason)}`,
    })),
    ...TEMP_FAIL_REASONS.map((reason) => ({
      metric: "delivery_error_rate" as const, key: `temp_fail:${reason}`, standardMetric: "DELIVERY_ERROR_RATE",
      filter: `error_type = ${quoted("temp_fail")} AND error_reason = ${quoted(reason)}`,
    })),
  ],
  auth: (["spf", "dkim", "dmarc"] as const).map((type) => ({
    metric: "auth_success_rate" as const, key: type, standardMetric: "AUTH_SUCCESS_RATE", filter: `auth_type = ${quoted(type)}`,
  })),
  // Default aggregation: mail whose From: domain is this domain.
  fbl_ids: [{ metric: "fbl_ids", key: "from_header", standardMetric: "FEEDBACK_LOOP_ID", list: true }],
};

const SAFE_FBL_ID = /^[^"\\\s]{1,200}$/;

/** The spam rate reads for these Feedback-ID values (unsafe values left out). */
export function fblRateSpecs(ids: Iterable<string>): MetricSpec[] {
  return [...new Set(ids)].filter((id) => SAFE_FBL_ID.test(id)).slice(0, MAX_FBL_IDS).map((id) => ({
    metric: "fbl_spam_rate" as const, key: id, standardMetric: "FEEDBACK_LOOP_SPAM_RATE", filter: `feedback_loop_id = ${quoted(id)}`,
  }));
}

/** Every value our Feedback-ID header carries (kinds, streams, the sender id); campaigns only when Google lists them. */
export function ourFeedbackIds(): string[] {
  const kinds = Object.keys(MAIL_KINDS);
  const streams = [...new Set(Object.values(MAIL_KINDS).map((kind) => kind.stream))];
  return [...kinds, ...streams, FEEDBACK_SENDER_ID];
}

type GoogleDate = { year: number; month: number; day: number };

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (at: Date) => at.toISOString().slice(0, 10);
const googleDate = (day: string): GoogleDate => ({ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)), day: Number(day.slice(8, 10)) });

export type DayRange = { from: string; to: string };

/** The UTC days read now: up to yesterday (Google has nothing for today), REREAD_DAYS back, or FIRST_READ_DAYS. */
export function syncRange(now: Date, days: number): DayRange {
  const yesterday = new Date(Date.parse(`${isoDay(now)}T00:00:00.000Z`) - DAY_MS);
  const span = Math.max(1, Math.min(FIRST_READ_DAYS, Math.floor(days)));
  return { from: isoDay(new Date(yesterday.getTime() - (span - 1) * DAY_MS)), to: isoDay(yesterday) };
}

export function daysOf(range: DayRange): string[] {
  const out: string[] = [];
  for (let at = Date.parse(`${range.from}T00:00:00.000Z`); at <= Date.parse(`${range.to}T00:00:00.000Z`); at += DAY_MS) {
    out.push(isoDay(new Date(at)));
  }
  return out;
}

/** One domainStats:query body: the specs named m0, m1, … (Google answers with these names), DAILY over the range. */
export function metricQuery(specs: MetricSpec[], range: DayRange, pageToken?: string | null) {
  return {
    metricDefinitions: specs.map((spec, index) => ({
      name: `m${index}`,
      baseMetric: { standardMetric: spec.standardMetric },
      ...(spec.filter ? { filter: spec.filter } : {}),
    })),
    timeQuery: { dateRanges: { dateRanges: [{ start: googleDate(range.from), end: googleDate(range.to) }] } },
    aggregationGranularity: "DAILY",
    pageSize: 200,
    ...(pageToken ? { pageToken } : {}),
  };
}

/** A value as Google read it: a number, a list (fbl_ids), or neither ("no number"). */
export type IncomingStat = { day: string; metric: StoredMetric; key: string; value: number | null; valueList: string[] | null };

type StatValue = {
  doubleValue?: number | string; floatValue?: number | string; intValue?: number | string;
  stringValue?: string; stringList?: { values?: unknown[] };
};
type DomainStat = { metric?: string; date?: Partial<GoogleDate>; value?: StatValue };

function numberOf(value: StatValue | undefined): number | null {
  const raw = value?.doubleValue ?? value?.floatValue ?? value?.intValue;
  if (raw === undefined || raw === null || raw === "") return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}

function listOf(value: StatValue | undefined): string[] | null {
  const items = [
    ...(Array.isArray(value?.stringList?.values) ? value!.stringList!.values! : []),
    ...(typeof value?.stringValue === "string" ? [value.stringValue] : []),
  ].filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
  return items.length ? items : null;
}

/** The values in one response for these specs (the names m0, m1, … in order). Lists of a day are merged and sorted. */
export function parseMetricStats(response: unknown, specs: MetricSpec[]): IncomingStat[] {
  const stats = ((response as { domainStats?: DomainStat[] } | null)?.domainStats ?? []);
  const out = new Map<string, IncomingStat>();
  for (const stat of stats) {
    const index = /^m(\d+)$/.exec(stat.metric ?? "")?.[1];
    const spec = index === undefined ? undefined : specs[Number(index)];
    const { year, month, day } = stat.date ?? {};
    if (!spec || !year || !month || !day) continue;
    const date = `${year}-${pad(month)}-${pad(day)}`;
    const id = `${date}|${spec.metric}|${spec.key}`;
    if (spec.list) {
      const list = listOf(stat.value);
      if (!list) continue;
      const before = out.get(id)?.valueList ?? [];
      out.set(id, { day: date, metric: spec.metric, key: spec.key, value: null, valueList: [...new Set([...before, ...list])].sort() });
    } else {
      const value = numberOf(stat.value);
      if (value === null) continue;
      out.set(id, { day: date, metric: spec.metric, key: spec.key, value, valueList: null });
    }
  }
  return [...out.values()];
}

export type GroupRead = {
  status: "ok" | "partial" | "error" | "setup";
  rows: IncomingStat[];
  requests: number;
  error?: string;
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error ?? "unknown error"));

/**
 * One group's values over the range: its specs DEFINITIONS_PER_REQUEST at a time, each request's pages followed
 * (MAX_PAGES at most). Never throws: a refused or failed request keeps the others' values and says why.
 */
export async function readMetricGroup(
  post: SpamPost,
  specs: MetricSpec[],
  range: DayRange,
  opts: { deadline?: number } = {},
): Promise<GroupRead> {
  const rows: IncomingStat[] = [];
  const errors: string[] = [];
  let setup: string | null = null;
  let requests = 0;
  let chunksOk = 0;
  const chunks: MetricSpec[][] = [];
  for (let at = 0; at < specs.length; at += DEFINITIONS_PER_REQUEST) chunks.push(specs.slice(at, at + DEFINITIONS_PER_REQUEST));
  for (const chunk of chunks) {
    let pageToken: string | null = null;
    let failed = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      if (opts.deadline && Date.now() > opts.deadline) {
        errors.push("시간이 모자라 남은 요청을 읽지 못했어요");
        failed = true;
        break;
      }
      requests += 1;
      try {
        const result = await post(metricQuery(chunk, range, pageToken));
        if (!result.ok) {
          setup = setupStepMissing(result.status, result.body) ?? setup;
          errors.push(`Postmaster ${result.status}: ${JSON.stringify(result.body).slice(0, 300)}`);
          failed = true;
          break;
        }
        rows.push(...parseMetricStats(result.body, chunk));
        pageToken = nextPageToken(result.body);
        if (!pageToken) break;
      } catch (error) {
        errors.push(errorText(error).slice(0, 300));
        failed = true;
        break;
      }
    }
    if (!failed) chunksOk += 1;
  }
  const merged = parseMerge(rows);
  if (chunksOk === chunks.length) return { status: "ok", rows: merged, requests };
  const error = errors.join(" | ").slice(0, 600);
  if (setup && chunksOk === 0) return { status: "setup", rows: merged, requests, error: setup };
  return { status: chunksOk > 0 ? "partial" : "error", rows: merged, requests, error };
}

/** Pages of one request can repeat a day: one value per day, metric and key (lists merged). */
function parseMerge(rows: IncomingStat[]): IncomingStat[] {
  const out = new Map<string, IncomingStat>();
  for (const row of rows) {
    const id = `${row.day}|${row.metric}|${row.key}`;
    const before = out.get(id);
    if (row.valueList && before?.valueList) {
      out.set(id, { ...row, valueList: [...new Set([...before.valueList, ...row.valueList])].sort() });
    } else {
      out.set(id, row);
    }
  }
  return [...out.values()];
}

/** Each day of a read that succeeded but gave no spam rate: a "no number" row. */
export function noNumberDays(range: DayRange, read: IncomingStat[]): IncomingStat[] {
  const given = new Set(read.filter((row) => row.metric === "spam_rate").map((row) => row.day));
  return daysOf(range).filter((day) => !given.has(day))
    .map((day) => ({ day, metric: "spam_rate" as const, key: "", value: null, valueList: null }));
}

/** The Feedback-ID values Google listed in these rows. */
export function listedFeedbackIds(rows: IncomingStat[]): string[] {
  return [...new Set(rows.filter((row) => row.metric === "fbl_ids").flatMap((row) => row.valueList ?? []))].sort();
}

export type StatHistoryEntry = { value: number | null; value_list: string[] | null; number_at: string | null; read_at: string };

/** A row of public.gmail_postmaster_stats. */
export type StoredStat = {
  domain: string;
  day: string;
  metric: string;
  key: string;
  value: number | null;
  value_list: string[] | null;
  /** The first read that covered this day. */
  first_read_at: string;
  /** When the current number was first read (null: no number yet). */
  number_at: string | null;
  /** The last read that gave the current number (or, with no number, the last read that gave none). */
  read_at: string;
  /** Numbers Google later changed, oldest first (HISTORY_MAX at most). */
  history: StatHistoryEntry[];
};

const hasNumber = (row: { value: number | null; value_list?: string[] | null; valueList?: string[] | null }) =>
  row.value !== null || Boolean(row.value_list ?? row.valueList);

const sameNumber = (stored: StoredStat, read: IncomingStat) =>
  stored.value === read.value && JSON.stringify(stored.value_list ?? null) === JSON.stringify(read.valueList ?? null);

/**
 * The rows to write for one domain after a read: new days, numbers that came or changed, and the read time of numbers
 * read again. A read without a number never erases one (the stored number stays, untouched).
 */
export function mergeStats(domain: string, stored: StoredStat[], read: IncomingStat[], nowIso: string): StoredStat[] {
  const byId = new Map(stored.map((row) => [`${row.day}|${row.metric}|${row.key}`, row] as const));
  const out: StoredStat[] = [];
  for (const row of read) {
    const before = byId.get(`${row.day}|${row.metric}|${row.key}`);
    const number = hasNumber(row);
    if (!before) {
      out.push({
        domain, day: row.day, metric: row.metric, key: row.key, value: row.value, value_list: row.valueList,
        first_read_at: nowIso, number_at: number ? nowIso : null, read_at: nowIso, history: [],
      });
      continue;
    }
    if (!number) {
      if (!hasNumber(before)) out.push({ ...before, read_at: nowIso });
      continue;
    }
    if (!hasNumber(before)) {
      out.push({ ...before, value: row.value, value_list: row.valueList, number_at: nowIso, read_at: nowIso });
      continue;
    }
    if (sameNumber(before, row)) {
      out.push({ ...before, read_at: nowIso });
      continue;
    }
    const history = [...(before.history ?? []), {
      value: before.value, value_list: before.value_list, number_at: before.number_at, read_at: before.read_at,
    }].slice(-HISTORY_MAX);
    out.push({ ...before, value: row.value, value_list: row.valueList, number_at: nowIso, read_at: nowIso, history });
  }
  return out;
}

export type DomainSync = {
  domain: string;
  user: string;
  status: "ok" | "partial" | "error" | "setup" | "skipped";
  range: DayRange | null;
  groups: Partial<Record<MetricGroupName, { status: GroupRead["status"] | "skipped"; rows: number; requests: number; error?: string }>>;
  rowsWritten: number;
  detail?: string;
};

/** A domain's status from its groups: the spam rate decides whether the read counts, the rest whether it is whole. */
export function domainStatus(groups: DomainSync["groups"]): DomainSync["status"] {
  const spam = groups.spam?.status;
  if (spam === "setup") return "setup";
  if (spam !== "ok") return "error";
  return Object.values(groups).every((group) => group?.status === "ok") ? "ok" : "partial";
}
