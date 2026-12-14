/**
 * /ops GTM 플레이 · 메일 현황 (탭 7): every mail Harper sends, checked against the limits that stop it. Pure: the
 * server reads the facts (store.server.ts) and turns them into this view; the screen only draws it.
 *
 * Shape (Shaun 12/3·12/4, from the screen example):
 * - 기준 점검: one row per sending domain (matchharper.com through Resend, talentharper.com through the Gmail API),
 *   under a Resend domain its 서비스 메일 (all but the GTM mailboxes) and each GTM mailbox; four columns 반송률 · Gmail
 *   스팸 신고율 · Outlook·Yahoo 스팸 신고율 · 수신거부율. A cell shows the period's value, how it was counted, whose limit
 *   applies ("○○ 기준: … 미만 유지") and a status word (통과 / 넘음 / 판단 불가). A column that cannot apply to a row is
 *   n/a (Gmail is per domain; the Gmail API brings no spam reports). 수신거부 has no limit.
 * - Limits: Resend's account-wide bounce 4% and spam reports 0.08% (its acceptable use policy), Google's 0.3% of a
 *   day's Gmail inbox mail, and Harper's own brake per GTM mailbox (agent/tickRules.ts: 7 days, bounces 3% once 50
 *   went out, 2 spam reports), judged on the worst 7 days inside the period.
 * - Gmail's value is the period's (Google's OVERALL rate, as /ops #5 shows it); its status follows Google's daily rule:
 *   any day at 0.3% or more is 넘음.
 * - 날짜별 추이: per day, each domain's Gmail spam rate (Google's UTC day) and bounce rate (counted on the day sent),
 *   with the same limits as lines, and the same numbers as a table, newest day first.
 * - 추정 신고 (Shaun 12/14): where Google gives a day's rate, rate × that UTC day's mail from the domain to Gmail
 *   addresses (gmail_daily_by_kind). Google divides by the mail that reached the inbox, so this is an upper bound.
 * - 값 없음 (Shaun 12/14): Google gives no number while a domain's daily Gmail volume is low; the screen says so.
 * - 첫 메일 반응: firstMails.ts.
 */
import { BRAKE_BOUNCE_RATE, BRAKE_COMPLAINTS, BRAKE_DAYS, BRAKE_MIN_SENT } from "../agent/tickRules";
import { NO_NUMBER_NOTE, type GmailSpam } from "../agent/postmaster";
import { addDays, periodLength } from "../agent/period";
import { buildFirstMailsView, type FirstMailFact, type FirstMailSeed, type FirstMailsView } from "./firstMails";

/** Resend's acceptable use policy, over all mail of the account. */
export const RESEND_BOUNCE_LIMIT = 0.04;
export const RESEND_COMPLAINT_LIMIT = 0.0008;
/** Google's sender rule: a day's spam rate never at 0.3% or more. */
export const GOOGLE_DAILY_SPAM_LIMIT = 0.003;

export type MailProvider = "resend" | "gmail";
/** A GTM agent mailbox (agent/senders.ts) and how it sends. */
export type MailBox = { email: string; domain: string; provider: MailProvider };

export type MailStatusFacts = {
  period: { from: string; to: string; label: string };
  /** Today, KST. */
  today: string;
  mailboxes: MailBox[];
  /** Resend mail per KST day sent and sending domain; `mailbox`: from a GTM mailbox. Bounces and reports on the sent day. */
  resend: Array<{ day: string; domain: string; mailbox: boolean; sent: number; bounced: number; complained: number }>;
  /** The first KST day any Resend mail was recorded (null: none yet). Days before it have no Resend numbers. */
  resendSince: string | null;
  /** GTM agent mail per mailbox and KST day sent, as its brake counts it. */
  gtm: Array<{ email: string; day: string; sent: number; bounced: number; complained: number; unsubscribed: number }>;
  /** People who turned off Harper's product mail or CRM mail, per KST day they did. */
  serviceUnsubscribed: Array<{ day: string; n: number }>;
  /** Service mail that carried an unsubscribe link, per KST day sent. */
  serviceLinked: Array<{ day: string; n: number }>;
  /** Each domain's Gmail spam rate over the period (null: not read). */
  gmail: Record<string, GmailSpam | null>;
  /** Mail each domain sent to Gmail addresses per UTC day (Google's day), all kinds: the 추정 신고 base. */
  gmailSent: Array<{ day: string; domain: string; n: number }>;
  /** Ashley's first mails of the last 14 KST days (firstMails.ts). */
  firstMails: FirstMailFact[];
  /** The mailboxes' read seed checks of the same days (agent/seedChecks.ts, E); none before its migration. */
  seedChecks?: FirstMailSeed[];
};

export type StatusTone = "pass" | "over" | "unknown";
export type MatrixCell =
  | { kind: "na" }
  | {
    kind: "value";
    value: string;
    /** At or over its limit. */
    over: boolean;
    /** No number (값 없음, —). */
    muted: boolean;
    measure: string;
    limit: string | null;
    status: { text: string; tone: StatusTone } | null;
  };
export type MatrixRow = { key: string; label: string; sub: string; child: boolean; cells: MatrixCell[] };
export type ChartLine = { value: number; label: string };
export type ChartSeries = { key: string; name: string; values: Array<number | null> };
export type ChartTip = { series: string; value: string; detail: string };
export type MailChart = { key: "gmail" | "bounce"; title: string; unit: string; lines: ChartLine[]; series: ChartSeries[]; tips: ChartTip[][] };
export type TableCell = { text: string; over: boolean; muted: boolean };

export type MailStatusView = {
  periodLabel: string;
  from: string;
  to: string;
  /** "11/27" per day of the period, oldest first. */
  dayLabels: string[];
  /** "11/27 (금)" per day. */
  dayNames: string[];
  heads: Array<{ label: string; tip: string }>;
  rows: MatrixRow[];
  /** Lines above the table (e.g. when Resend records start inside the period). */
  notes: string[];
  charts: MailChart[];
  table: { heads: string[]; rows: Array<{ day: string; cells: TableCell[] }> };
  /** Offer to fill the last 30 days from Resend's list (its records start later than Resend still keeps). */
  backfillOffered: boolean;
  /** 첫 메일 반응: the last 14 days, whatever the period. */
  firstMails: FirstMailsView;
};

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const num = (n: number) => n.toLocaleString("en-US");
export const pct = (rate: number) => `${(rate * 100).toFixed(2)}%`;
export const dayLabel = (day: string) => {
  const [, m, d] = day.split("-");
  return `${Number(m)}/${Number(d)}`;
};
const dayName = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return `${dayLabel(day)} (${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
};
const span = (from: string, to: string) => (from === to ? dayLabel(from) : `${dayLabel(from)}~${dayLabel(to)}`);

export function periodDays(from: string, to: string): string[] {
  const n = Math.max(1, periodLength(from, to));
  return Array.from({ length: n }, (_, i) => addDays(from, i));
}

type Counts = { sent: number; bounced: number; complained: number; unsubscribed: number };
const zero = (): Counts => ({ sent: 0, bounced: 0, complained: 0, unsubscribed: 0 });
const add = (a: Counts, b: Partial<Counts>) => {
  a.sent += b.sent ?? 0; a.bounced += b.bounced ?? 0; a.complained += b.complained ?? 0; a.unsubscribed += b.unsubscribed ?? 0;
};

/** Per-day counts over the period's days; `pick` chooses the rows. */
function byDay<T extends { day: string }>(days: string[], rows: readonly T[], pick: (row: T) => boolean, counts: (row: T) => Partial<Counts>): Counts[] {
  const index = new Map(days.map((day, i) => [day, i] as const));
  const out = days.map(zero);
  for (const row of rows) {
    const i = index.get(row.day);
    if (i !== undefined && pick(row)) add(out[i], counts(row));
  }
  return out;
}
const total = (list: Counts[]) => list.reduce((sum, c) => { add(sum, c); return sum; }, zero());

/**
 * The worst 7 days inside the period, as Harper's brake judges a mailbox: windows lying wholly inside it (a shorter
 * period is one window). For bounces only windows with at least BRAKE_MIN_SENT mails count; null: none did.
 */
export function worstWindow(days: string[], counts: Counts[], kind: "bounced" | "complained") {
  const windows: Array<[number, number]> = [];
  for (let end = BRAKE_DAYS - 1; end < days.length; end++) windows.push([end - BRAKE_DAYS + 1, end]);
  if (!windows.length) windows.push([0, days.length - 1]);
  let worst: { from: string; to: string; sent: number; n: number; rate: number } | null = null;
  for (const [a, b] of windows) {
    const sum = total(counts.slice(a, b + 1));
    if (kind === "bounced" && sum.sent < BRAKE_MIN_SENT) continue;
    const n = sum[kind];
    const rate = kind === "bounced" ? n / sum.sent : n;
    if (!worst || rate > worst.rate) worst = { from: days[a], to: days[b], sent: sum.sent, n, rate };
  }
  return worst;
}

const NA: MatrixCell = { kind: "na" };
const pass = { text: "통과", tone: "pass" as const };
const unknown = { text: "판단 불가", tone: "unknown" as const };
const LIMIT = {
  resendBounce: "Resend 기준: 4% 미만 유지",
  resendComplaint: "Resend 기준: 0.08% 미만 유지",
  google: "Google 기준: 하루 0.3% 미만 유지",
  brakeBounce: `하퍼 기준: ${BRAKE_DAYS}일 ${Math.round(BRAKE_BOUNCE_RATE * 100)}% 미만 유지`,
  brakeComplaint: `하퍼 기준: ${BRAKE_DAYS}일 ${BRAKE_COMPLAINTS}건 미만 유지`,
};

function rateCell(n: number, d: number, unit: string, opts: { limit?: number; limitText?: string; empty: string }): MatrixCell {
  if (!d) {
    return { kind: "value", value: "—", over: false, muted: true, measure: opts.empty, limit: opts.limitText ?? null, status: opts.limitText ? unknown : null };
  }
  const rate = n / d;
  const over = opts.limit !== undefined && rate >= opts.limit;
  return {
    kind: "value", value: pct(rate), over, muted: false, measure: `${num(n)}${unit} / ${num(d)}통`,
    limit: opts.limitText ?? null, status: opts.limitText ? (over ? { text: "넘음", tone: "over" } : pass) : null,
  };
}

/** A GTM mailbox's 반송률 cell: the period's rate, its status from the brake's worst 7 days. */
function brakeBounceCell(days: string[], counts: Counts[]): MatrixCell {
  const sum = total(counts);
  const worst = worstWindow(days, counts, "bounced");
  const cell = rateCell(sum.bounced, sum.sent, "", { empty: "보낸 메일 없음" });
  if (cell.kind !== "value") return cell;
  const over = Boolean(worst && worst.rate >= BRAKE_BOUNCE_RATE);
  return {
    ...cell,
    over,
    measure: worst ? cell.measure : `${cell.measure} · ${BRAKE_DAYS}일 ${BRAKE_MIN_SENT}통부터 판단`,
    limit: LIMIT.brakeBounce,
    status: !worst ? unknown : over ? { text: `넘음: ${span(worst.from, worst.to)} ${pct(worst.rate)}`, tone: "over" } : pass,
  };
}

function brakeComplaintCell(days: string[], counts: Counts[]): MatrixCell {
  const sum = total(counts);
  const worst = worstWindow(days, counts, "complained");
  const cell = rateCell(sum.complained, sum.sent, "건", { empty: "보낸 메일 없음" });
  if (cell.kind !== "value") return cell;
  const over = Boolean(worst && worst.n >= BRAKE_COMPLAINTS);
  return {
    ...cell,
    over,
    limit: LIMIT.brakeComplaint,
    status: over && worst ? { text: `넘음: ${span(worst.from, worst.to)} ${worst.n}건`, tone: "over" } : pass,
  };
}

/** 추정 신고: a day's rate × its Gmail volume, an upper bound (Google divides by the mail that reached the inbox). */
export function estimatedReports(rate: number, gmailSent: number | undefined): number | null {
  if (!gmailSent || rate <= 0) return null;
  return Math.max(1, Math.round(rate * gmailSent));
}
export const estimateText = (n: number) => `추정 신고 최대 ${num(n)}건`;

/** A domain's Gmail spam days inside the period, and what the screen says of a day without a number. */
function gmailDays(spam: GmailSpam | null | undefined, days: string[], today: string, sent?: Map<string, number>) {
  const rates = new Map<string, number>();
  if (spam?.status === "ok") for (const day of spam.days) rates.set(day.day, day.rate);
  const latest = spam?.status === "ok" && spam.days.length ? spam.days[spam.days.length - 1].day : null;
  // Google gives a day one or two days late: a missing day after the newest one, in the last three days, is pending.
  const pendingFrom = latest && latest >= addDays(today, -3) ? addDays(latest, 1) : addDays(today, -2);
  return days.map((day) => {
    const rate = rates.get(day);
    const gmail = sent?.get(day);
    if (rate !== undefined) {
      const reports = estimatedReports(rate, gmail);
      return { rate, text: pct(rate), reports, detail: reports ? `${estimateText(reports)} (Gmail로 ${num(gmail ?? 0)}통)` : "" };
    }
    const pending = day >= pendingFrom;
    return { rate: null, text: pending ? "아직" : "값 없음", reports: null, detail: !pending && gmail ? `Gmail로 ${num(gmail)}통` : "", noNumber: !pending };
  });
}

function gmailCell(spam: GmailSpam | null | undefined, days: string[], today: string, sent?: Map<string, number>): MatrixCell {
  if (!spam) {
    return { kind: "value", value: "—", over: false, muted: true, measure: "읽을 메일함이 없어요", limit: LIMIT.google, status: unknown };
  }
  if (spam.status !== "ok") {
    return { kind: "value", value: "읽지 못함", over: false, muted: true, measure: spam.reason.slice(0, 80), limit: LIMIT.google, status: unknown };
  }
  const known = gmailDays(spam, days, today, sent).map((d, i) => ({ ...d, day: days[i] })).filter((d) => d.rate !== null);
  if (!known.length) {
    return {
      kind: "value", value: "값 없음", over: false, muted: true,
      measure: spam.days.length ? "이 기간 값이 아직 없어요" : NO_NUMBER_NOTE, limit: LIMIT.google, status: unknown,
    };
  }
  const reports = known.reduce((sum, d) => sum + (d.reports ?? 0), 0);
  const top = known.reduce((a, b) => ((b.rate ?? 0) > (a.rate ?? 0) ? b : a));
  const overDays = known.filter((d) => (d.rate ?? 0) >= GOOGLE_DAILY_SPAM_LIMIT).length;
  const rate = spam.period?.rate ?? null;
  return {
    kind: "value",
    value: rate === null ? "—" : pct(rate),
    over: rate !== null && rate >= GOOGLE_DAILY_SPAM_LIMIT,
    muted: rate === null,
    measure: `가장 높은 하루: ${dayLabel(top.day)} ${pct(top.rate ?? 0)}${reports ? ` · 기간 ${estimateText(reports)}` : ""}`,
    limit: LIMIT.google,
    status: overDays ? { text: `넘음 ${overDays}일`, tone: "over" } : pass,
  };
}

const HEADS = [
  {
    label: "반송률",
    tip: "무엇: 받는 쪽이 영구히 거부한 메일 (없는 주소 등)\n계산: 반송 ÷ 보낸 메일, 보낸 날에 셈\n기준: Resend는 계정 전체 4% 미만, GTM 메일함은 7일 3% 미만 (넘으면 그 메일함 발송이 자동으로 멈춤)",
  },
  {
    label: "Gmail 스팸 신고율",
    tip: `무엇: Gmail 사용자가 스팸 신고한 비율 (Google Postmaster)\n값: 고른 기간 전체 값 (Google이 기간을 합쳐 주는 값)\n상태: Google은 하루씩 판단해서, 하루라도 0.3%를 넘으면 넘음. 회색 줄은 가장 높은 하루\n추정 신고: 그날 신고율 × 그날 이 도메인이 Gmail 주소로 보낸 메일 수. Google은 받은편지함에 들어간 메일로 나누므로 실제 신고는 이보다 적거나 같아요\n기준: 하루 0.3% 미만 (Google), 0.1% 아래 권장\n한계: 도메인 단위라 메일함별 값은 없음 · 1~2일 늦게 옴 · 값 없음: ${NO_NUMBER_NOTE}`,
  },
  {
    label: "Outlook·Yahoo 스팸 신고율",
    tip: "무엇: Outlook·Yahoo 사용자의 스팸 신고 (신고를 한 건씩 알려 주는 곳은 이 둘뿐)\n계산: 신고 ÷ 보낸 모든 메일\n기준: Resend 계정 전체 0.08% 미만, GTM 메일함은 7일 2건 미만 (넘으면 자동으로 멈춤)\n한계: Gmail API로 보낸 메일은 신고가 오지 않음",
  },
  {
    label: "수신거부율",
    tip: "무엇: 링크·원클릭 버튼으로 수신거부한 수\n계산: 수신거부 ÷ 수신거부 링크가 있는 보낸 메일\n서비스 메일: 링크가 있는 메일은 추천 메일(12/1부터)과 CRM 단체 메일, 수신거부는 누른 날로 셈\nGTM 메일함: 보낸 날로 셈\n기준: 정해진 기준 없음",
  },
];

export function buildMailStatusView(facts: MailStatusFacts): MailStatusView {
  const { period, today } = facts;
  const days = periodDays(period.from, period.to);
  const since = facts.resendSince;
  const resendDomains = [...new Set([
    ...facts.resend.map((row) => row.domain),
    ...facts.mailboxes.filter((box) => box.provider === "resend").map((box) => box.domain),
  ].filter(Boolean))].sort();
  const gmailDomains = [...new Set(facts.mailboxes.filter((box) => box.provider === "gmail").map((box) => box.domain))]
    .filter((domain) => !resendDomains.includes(domain)).sort();
  const boxesOf = (domain: string) => facts.mailboxes.filter((box) => box.domain === domain).sort((a, b) => a.email.localeCompare(b.email));
  const gtmCounts = (emails: string[]) => byDay(days, facts.gtm, (row) => emails.includes(row.email), (row) => row);
  const resendCounts = (domain: string, which: "all" | "service") =>
    byDay(days, facts.resend, (row) => row.domain === domain && (which === "all" || !row.mailbox), (row) => row);
  // Service-mail unsubscribes are the person's, not a domain's: they go with the Resend domain that sent most service mail.
  const serviceDomain = resendDomains
    .map((domain) => ({ domain, sent: total(resendCounts(domain, "service")).sent }))
    .sort((a, b) => b.sent - a.sent)[0]?.domain ?? null;
  const serviceUnsub = byDay(days, facts.serviceUnsubscribed, () => true, (row) => ({ unsubscribed: row.n }));
  const serviceLinked = byDay(days, facts.serviceLinked, () => true, (row) => ({ sent: row.n }));
  const noRecord = since ? "보낸 메일 없음" : "기록 없음";
  const gmailSent = new Map<string, Map<string, number>>();
  for (const row of facts.gmailSent) {
    const perDay = gmailSent.get(row.domain) ?? gmailSent.set(row.domain, new Map()).get(row.domain)!;
    perDay.set(row.day, (perDay.get(row.day) ?? 0) + row.n);
  }

  const rows: MatrixRow[] = [];
  for (const domain of resendDomains) {
    const all = total(resendCounts(domain, "all"));
    const service = total(resendCounts(domain, "service"));
    const boxes = boxesOf(domain);
    const boxTotals = total(gtmCounts(boxes.map((box) => box.email)));
    const svcUnsub = domain === serviceDomain ? total(serviceUnsub).unsubscribed : 0;
    const svcLinked = domain === serviceDomain ? total(serviceLinked).sent : 0;
    rows.push({
      key: domain, label: domain, sub: "Resend로 보낸 모든 메일", child: false,
      cells: [
        rateCell(all.bounced, all.sent, "", { limit: RESEND_BOUNCE_LIMIT, limitText: LIMIT.resendBounce, empty: noRecord }),
        gmailCell(facts.gmail[domain], days, today, gmailSent.get(domain)),
        rateCell(all.complained, all.sent, "건", { limit: RESEND_COMPLAINT_LIMIT, limitText: LIMIT.resendComplaint, empty: noRecord }),
        rateCell(svcUnsub + boxTotals.unsubscribed, svcLinked + boxTotals.sent, "", { empty: "링크 있는 메일 없음" }),
      ],
    });
    const locals = boxes.map((box) => `${box.email.split("@")[0]}@`);
    rows.push({
      key: `${domain}:service`, label: "서비스 메일",
      sub: locals.length ? `${domain}에서 ${locals.join(", ")} 말고 보낸 모든 메일` : `${domain}에서 보낸 모든 메일`, child: true,
      cells: [
        rateCell(service.bounced, service.sent, "", { empty: noRecord }),
        NA,
        rateCell(service.complained, service.sent, "건", { empty: noRecord }),
        rateCell(svcUnsub, svcLinked, "", { empty: "링크 있는 메일 없음" }),
      ],
    });
    for (const box of boxes) {
      const counts = gtmCounts([box.email]);
      const sum = total(counts);
      rows.push({
        key: box.email, label: box.email, sub: "GTM 에이전트 메일함", child: true,
        cells: [
          brakeBounceCell(days, counts), NA, brakeComplaintCell(days, counts),
          rateCell(sum.unsubscribed, sum.sent, "", { empty: "보낸 메일 없음" }),
        ],
      });
    }
  }
  for (const domain of gmailDomains) {
    const boxes = boxesOf(domain);
    const counts = gtmCounts(boxes.map((box) => box.email));
    const sum = total(counts);
    const single = boxes.length === 1;
    rows.push({
      key: domain, label: domain, sub: single ? `Gmail API로 보낸 모든 메일 (${boxes[0].email})` : "Gmail API로 보낸 모든 메일", child: false,
      cells: [
        single ? brakeBounceCell(days, counts) : rateCell(sum.bounced, sum.sent, "", { empty: "보낸 메일 없음" }),
        gmailCell(facts.gmail[domain], days, today, gmailSent.get(domain)),
        NA,
        rateCell(sum.unsubscribed, sum.sent, "", { empty: "보낸 메일 없음" }),
      ],
    });
    if (!single) {
      for (const box of boxes) {
        const own = gtmCounts([box.email]);
        const ownSum = total(own);
        rows.push({
          key: box.email, label: box.email, sub: "GTM 에이전트 메일함", child: true,
          cells: [brakeBounceCell(days, own), NA, NA, rateCell(ownSum.unsubscribed, ownSum.sent, "", { empty: "보낸 메일 없음" })],
        });
      }
    }
  }

  // Charts and the table: one series per domain, Resend domains first.
  const domains = [...resendDomains, ...gmailDomains];
  const isResend = (domain: string) => resendDomains.includes(domain);
  const gmailSeries = domains.map((domain) => ({ domain, days: gmailDays(facts.gmail[domain], days, today, gmailSent.get(domain)) }));
  const bounceSeries = domains.map((domain) => {
    const counts = isResend(domain) ? resendCounts(domain, "all") : gtmCounts(boxesOf(domain).map((box) => box.email));
    return {
      domain,
      days: counts.map((c, i) => {
        if (isResend(domain) && (!since || days[i] < since)) return { rate: null, text: "기록 없음", detail: "" };
        if (!c.sent) return { rate: null, text: "보낸 메일 없음", detail: "" };
        return { rate: c.bounced / c.sent, text: pct(c.bounced / c.sent), detail: `${num(c.bounced)} / ${num(c.sent)}통` };
      }),
    };
  });
  const bounceLimit = (domain: string) => (isResend(domain) ? RESEND_BOUNCE_LIMIT : BRAKE_BOUNCE_RATE);
  const charts: MailChart[] = [
    {
      key: "gmail", title: "Gmail 스팸 신고율", unit: "하루(UTC) 값",
      lines: [{ value: GOOGLE_DAILY_SPAM_LIMIT, label: LIMIT.google }],
      series: gmailSeries.map((s) => ({ key: s.domain, name: s.domain, values: s.days.map((d) => d.rate) })),
      tips: days.map((_, i) => gmailSeries.map((s) => ({ series: s.domain, value: s.days[i].text, detail: s.days[i].detail }))),
    },
    {
      key: "bounce", title: "반송률", unit: "보낸 날 기준",
      lines: [
        { value: RESEND_BOUNCE_LIMIT, label: LIMIT.resendBounce },
        ...(facts.mailboxes.length ? [{ value: BRAKE_BOUNCE_RATE, label: LIMIT.brakeBounce }] : []),
      ],
      series: bounceSeries.map((s) => ({ key: s.domain, name: s.domain, values: s.days.map((d) => d.rate) })),
      tips: days.map((_, i) => bounceSeries.map((s) => ({ series: s.domain, value: s.days[i].text, detail: s.days[i].detail }))),
    },
  ];
  const tableRows = days.map((day, i) => ({
    day: dayName(day),
    cells: [
      ...gmailSeries.map((s) => {
        const d = s.days[i];
        return { text: d.reports ? `${d.text} · ${estimateText(d.reports)}` : d.text, over: d.rate !== null && d.rate >= GOOGLE_DAILY_SPAM_LIMIT, muted: d.rate === null };
      }),
      ...bounceSeries.map((s) => {
        const d = s.days[i];
        return { text: d.detail ? `${d.text} · ${d.detail}` : d.text, over: d.rate !== null && d.rate >= bounceLimit(s.domain), muted: d.rate === null };
      }),
    ],
  })).reverse();

  const notes: string[] = [];
  if (resendDomains.length && (!since || since > period.from)) {
    notes.push(since
      ? `Resend 메일 기록은 ${dayLabel(since)}부터 있어요. ${resendDomains.join(", ")}와 서비스 메일 값은 그날부터 셉니다.`
      : "Resend 메일 기록이 아직 없어요. 기록은 배포 뒤 보낸 메일부터 쌓입니다.");
  }
  const noNumber = gmailSeries.filter((s) => facts.gmail[s.domain]?.status === "ok" && s.days.some((d) => "noNumber" in d && d.noNumber));
  if (noNumber.length) notes.push(`Gmail 스팸 신고율 값 없음 (${noNumber.map((s) => s.domain).join(", ")}): ${NO_NUMBER_NOTE}`);
  return {
    periodLabel: period.label,
    from: period.from,
    to: period.to,
    dayLabels: days.map(dayLabel),
    dayNames: days.map(dayName),
    heads: HEADS,
    rows,
    notes,
    charts,
    table: {
      heads: [...domains.map((domain) => `Gmail · ${domain}`), ...domains.map((domain) => `반송 · ${domain}`)],
      rows: tableRows,
    },
    // Resend keeps 30 days: offer to fill them while its records start later than that.
    backfillOffered: resendDomains.length > 0 && (!since || since > addDays(today, -28)),
    firstMails: buildFirstMailsView(facts.firstMails, facts.mailboxes.map((box) => box.email), today, facts.seedChecks ?? []),
  };
}
