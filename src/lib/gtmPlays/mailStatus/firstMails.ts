/**
 * /ops 메일 현황 · 첫 메일 반응 (Shaun 12/14): Ashley's first mails per sending mailbox and KST day sent, over the last
 * 14 days, split by where they went (개인 Gmail · 그 밖의 개인 메일 · 회사 주소), with what the people did: 페이지 방문
 * within 24 hours (the mail's link opened a Harper page, gtm_mails.first_opened_at), 답장 within 48 hours, 수신 거부
 * and 반송. Why: Postmaster gives one spam number per domain and none at all when the domain's Gmail volume is low, so
 * a drop in Gmail inboxing shows first as personal-Gmail page visits falling while company addresses hold (12/11:
 * talentharper.com's personal Gmail fell from 23% to 3%, company addresses stayed near 19%).
 *
 * Pure: the server reads the facts (store.server.ts), this shapes them, and the screen picks the metric and the
 * recipient kind with the same helpers (firstMailCell), so the toggles need no new request.
 */
import { PERSONAL_MAIL_DOMAINS, mailDomain } from "../personalMail";
import { addDays } from "../agent/period";

export const FIRST_MAIL_DAYS = 14;

export type RecipientKind = "gmail" | "webmail" | "company";
export type RecipientChoice = "all" | RecipientKind;
export const RECIPIENT_CHOICES: Array<[RecipientChoice, string]> = [
  ["all", "전체"], ["gmail", "개인 Gmail"], ["webmail", "그 밖의 개인 메일"], ["company", "회사 주소"],
];

const GMAIL = new Set(["gmail.com", "googlemail.com"]);
/** Free mail besides Gmail: the senders' personal list, and two Chinese providers seen in the lists. */
const WEBMAIL = new Set<string>([...PERSONAL_MAIL_DOMAINS.filter((domain) => !GMAIL.has(domain)), "qq.com", "163.com"]);
export const GMAIL_RECIPIENT_DOMAINS = [...GMAIL];
export const WEBMAIL_RECIPIENT_DOMAINS = [...WEBMAIL];

export function recipientKind(email: string | null | undefined): RecipientKind {
  const domain = mailDomain(email);
  return GMAIL.has(domain) ? "gmail" : WEBMAIL.has(domain) ? "webmail" : "company";
}

export type FirstMailCounts = { sent: number; visited: number; replied: number; unsubscribed: number; bounced: number };
/** One mailbox's first mails of one KST day to one recipient kind. */
export type FirstMailFact = FirstMailCounts & { email: string; day: string; kind: RecipientKind };

export type FirstMailMetric = "visited" | "replied" | "unsubscribed" | "bounced" | "sent";
export const FIRST_MAIL_METRICS: Array<[FirstMailMetric, string]> = [
  ["visited", "페이지 방문율"], ["replied", "답장률"], ["unsubscribed", "수신 거부율"], ["bounced", "반송률"], ["sent", "첫 메일 수"],
];
export const FIRST_MAIL_TIP = [
  "무엇: Ashley가 보낸 첫 메일 (후속 메일·요청 메일·테스트 제외), 보낸 날(한국 시간)로 셈",
  "받는 곳: 개인 Gmail = gmail.com · googlemail.com, 그 밖의 개인 메일 = 네이버·다음·카카오·Outlook·Yahoo 등, 회사 주소 = 나머지",
  "페이지 방문율: 보낸 뒤 24시간 안에 메일 링크로 하퍼 페이지를 연 사람 ÷ 첫 메일",
  "답장률: 보낸 뒤 48시간 안에 답장한 사람 ÷ 첫 메일",
  "수신 거부율 · 반송률: 그 메일에서 나온 수신 거부 · 반송 ÷ 첫 메일",
  "셈 중: 24시간·48시간이 아직 안 끝난 날 (합계에서 뺌)",
].join("\n");

const zero = (): FirstMailCounts => ({ sent: 0, visited: 0, replied: 0, unsubscribed: 0, bounced: 0 });
function add(a: FirstMailCounts, b: FirstMailCounts) {
  a.sent += b.sent; a.visited += b.visited; a.replied += b.replied; a.unsubscribed += b.unsubscribed; a.bounced += b.bounced;
}

/** A mailbox's read seed check (agent/seedChecks.ts, E): its Korea-time day and the personal Gmail seeds' placements. */
export type FirstMailSeed = {
  email: string; day: string; at: string; inbox: number; total: number; spam: number; shape: "styled" | "plain";
  /** A seed-only experiment's check (agent/seedChecks.ts SEED_ARMS): tagged "시험", it is not the mail as sent. */
  experiment?: boolean;
  /** That experiment's arm, as /ops names it ("링크 없음"): the tag reads "시험: 링크 없음". */
  armLabel?: string | null;
};
/** A day's seed line under the cell ("시드 5/6 ①"); alert: 2 or more personal Gmail seeds in spam. */
export type FirstMailSeedCell = { text: string; alert: boolean } | null;

export type FirstMailRow = {
  key: string;
  label: string;
  sub: string;
  child: boolean;
  /** Per recipient choice, the counts per day (the view's days, oldest first). */
  counts: Record<RecipientChoice, FirstMailCounts[]>;
  /** Per day, the mailbox's seed check that day (a domain total over several mailboxes: none). */
  seeds: FirstMailSeedCell[];
};
export type FirstMailsView = { days: string[]; dayLabels: string[]; today: string; rows: FirstMailRow[] };

/** Days whose window has not closed: a mail sent late on day d gets its 24 hours until late on d + 1. */
export function stillCounting(metric: FirstMailMetric, day: string, today: string) {
  if (metric === "visited") return day >= addDays(today, -1);
  if (metric === "replied") return day >= addDays(today, -2);
  return false;
}

export type FirstMailCell = { text: string; sub: string; muted: boolean };
const rate = (n: number, d: number) => `${((n / d) * 100).toFixed(1)}%`;
const num = (n: number) => n.toLocaleString("en-US");

/** One day's cell (pending: the window is still open, so the rate can still grow). */
export function firstMailCell(counts: FirstMailCounts, metric: FirstMailMetric, pending = false): FirstMailCell {
  if (!counts.sent) return { text: "—", sub: "", muted: true };
  if (metric === "sent") return { text: num(counts.sent), sub: "통", muted: false };
  const n = counts[metric];
  return { text: rate(n, counts.sent), sub: `${num(n)} / ${num(counts.sent)}통${pending ? " · 셈 중" : ""}`, muted: pending };
}

/** The row's total over the days whose window has closed (all days for 첫 메일 수 · 수신 거부 · 반송). */
export function firstMailTotal(row: FirstMailCounts[], days: string[], today: string, metric: FirstMailMetric): FirstMailCell {
  const sum = zero();
  row.forEach((counts, i) => { if (!stillCounting(metric, days[i], today)) add(sum, counts); });
  return firstMailCell(sum, metric);
}

/**
 * Rows: per sending domain its total, then each of its mailboxes (a domain with one mailbox shows only the domain,
 * its mailbox named in the sub line). Domains and mailboxes come from the facts and the current senders, so a
 * mailbox that sent in the 14 days but is no longer used still shows.
 */
export function seedCell(seed: FirstMailSeed | undefined): FirstMailSeedCell {
  if (!seed || !seed.total) return null;
  // Tag what was not today's plain first mail: a seed-only experiment, or the old styled shape (①, before 12/15).
  const tag = seed.experiment ? ` 시험${seed.armLabel ? `: ${seed.armLabel}` : ""}` : seed.shape === "styled" ? " ①" : "";
  return { text: `시드 ${seed.inbox}/${seed.total}${tag}`, alert: seed.spam >= 2 };
}

export function buildFirstMailsView(
  facts: readonly FirstMailFact[], mailboxes: readonly string[], today: string, seedChecks: readonly FirstMailSeed[] = [],
): FirstMailsView {
  const from = addDays(today, -(FIRST_MAIL_DAYS - 1));
  const days = Array.from({ length: FIRST_MAIL_DAYS }, (_, i) => addDays(from, i));
  const index = new Map(days.map((day, i) => [day, i] as const));
  const emails = [...new Set([...mailboxes, ...facts.map((fact) => fact.email)].map((email) => email.trim().toLowerCase()).filter(Boolean))];
  const domains = [...new Set(emails.map((email) => mailDomain(email)).filter(Boolean))].sort();
  const empty = (): Record<RecipientChoice, FirstMailCounts[]> => ({
    all: days.map(zero), gmail: days.map(zero), webmail: days.map(zero), company: days.map(zero),
  });
  const countsOf = (pick: (email: string) => boolean) => {
    const out = empty();
    for (const fact of facts) {
      const i = index.get(fact.day);
      if (i === undefined || !pick(fact.email)) continue;
      add(out.all[i], fact);
      add(out[fact.kind][i], fact);
    }
    return out;
  };
  // A mailbox's latest read check per day.
  const seedOn = new Map<string, FirstMailSeed>();
  for (const seed of seedChecks) {
    const key = `${seed.email.trim().toLowerCase()}|${seed.day}`;
    const had = seedOn.get(key);
    if (!had || had.at < seed.at) seedOn.set(key, seed);
  }
  const seedsOf = (box: string | null) => days.map((day) => (box ? seedCell(seedOn.get(`${box}|${day}`)) : null));
  const rows: FirstMailRow[] = [];
  for (const domain of domains) {
    const boxes = emails.filter((email) => mailDomain(email) === domain).sort();
    rows.push({
      key: `first:${domain}`, label: domain, child: false,
      sub: boxes.length === 1 ? `메일함 ${boxes[0]}` : `메일함 ${boxes.length}개 합계`,
      counts: countsOf((email) => mailDomain(email) === domain),
      seeds: seedsOf(boxes.length === 1 ? boxes[0] : null),
    });
    if (boxes.length > 1) {
      for (const box of boxes) rows.push({ key: `first:${box}`, label: box, sub: "", child: true, counts: countsOf((email) => email === box), seeds: seedsOf(box) });
    }
  }
  const dayLabels = days.map((day) => {
    const [, m, d] = day.split("-");
    return `${Number(m)}/${Number(d)}`;
  });
  return { days, dayLabels, today, rows };
}
