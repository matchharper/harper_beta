/**
 * The daily talent GTM report in Slack #gtm-talent (Shaun 12/15; docs/talent-gtm-daily-slack-report-ko.md): one
 * message with every channel's signups, what a signup cost and how many delegated, and three comments under it
 * (날짜별 가입, Ashley 메일, 공고별 유입). The reply cards (replyCard.ts) go under the same message. Counts next to the
 * week before instead of day-over-day percentages: a day has 20~80 signups, so its percentages mostly show noise.
 * Pure: dailyReport.server.ts reads the numbers, the cron route posts.
 */
import {
  addTalentGtmDateDays, TALENT_GTM_ROW_KEYS, type TalentGtmReport, type TalentGtmRowKey,
} from "@/lib/growthTalentGtmReport";

/** The /ops link that opens 하루별 성능 on a period. */
export function reportLink(origin: string, period: { from: string; to: string }): string {
  const url = new URL("/ops/gtm-plays", origin);
  url.searchParams.set("tab", "5");
  url.searchParams.set("open", "daily");
  url.searchParams.set("from", period.from);
  url.searchParams.set("to", period.to);
  return url.toString();
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const weekday = (day: string) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
/** 12/14 (월) */
export const dayTitle = (day: string) => `${shortDay(day)} (${weekday(day)})`;
const dayLabel = (day: string) => `${shortDay(day)} ${weekday(day)}`;
const spanLabel = (span: { from: string; to: string }) => `${shortDay(span.from)}~${shortDay(span.to)}`;
const count = (value: number) => value.toLocaleString("en-US");
const money = (usd: number) => `$${usd.toFixed(2)}`;
const NONE = "n/a";

/** What LinkedIn charges for one job slot a year (Shaun 12/15), assumed the same for every slot. */
export const LINKEDIN_SLOT_USD_A_YEAR = 1_600;
/** Fewer people than this say nothing as a rate. */
const DELEGATED_MIN_PEOPLE = 10;
/** The postings the 공고별 유입 comment lists; the rest are on /ops. */
const JOB_ROWS_MAX = 6;

/** The report's spans, each 7 days: 최근 7일, 그 전 7일, and the latest 7 days whose signups had 3 days to delegate. */
export function reportSpans(date: string) {
  const day = (offset: number) => addTalentGtmDateDays(date, offset);
  return {
    week: { from: day(-6), to: date },
    previous: { from: day(-13), to: day(-7) },
    delegation: { from: day(-9), to: day(-3) },
  };
}

/** One KST day of Ashley's mails: what happened on that day, not what came of the people found on it (/ops). */
export type AshleyDay = {
  day: string; sent: number; opened: number; newReplies: number; costUsd: number;
};

export type DailyReportInput = {
  report: TalentGtmReport;
  /** The signups of spans.delegation that delegated within 3 days of signing up (the /ops/metrics 맡김 rule). */
  delegated: ReadonlySet<string>;
  /** LinkedIn's paid job slots; null when the board has not been read (the cost is n/a then). */
  linkedinSlots: number | null;
  /** The report's 14 days. */
  ashleyDays: readonly AshleyDay[];
  origin: string;
};

export type SlackBlock = Record<string, unknown>;
export type SlackMessage = { text: string; blocks: SlackBlock[] };

const section = (text: string): SlackBlock => ({ type: "section", text: { type: "mrkdwn", text } });
const small = (text: string): SlackBlock => ({ type: "context", elements: [{ type: "mrkdwn", text }] });

/**
 * A Slack table block, not a code block: Slack draws Hangul narrower than two letters in a code block, so the columns
 * slid apart (11/19). The first column left, the numbers right; a bold last line is the 합계.
 */
function table(rows: string[][], options: { total?: boolean } = {}): SlackBlock {
  const bold = (text: string) => ({
    type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text, style: { bold: true } }] }],
  });
  return {
    type: "table",
    column_settings: rows[0].map((_, index) => ({ align: index === 0 ? "left" : "right" })),
    rows: rows.map((row, index) => row.map((text) => (
      options.total && index === rows.length - 1 ? bold(text) : { type: "raw_text", text }
    ))),
  };
}

const inSpan = (span: { from: string; to: string }) => (item: { date: string }) => item.date >= span.from && item.date <= span.to;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function rowLabel(row: TalentGtmRowKey, report: TalentGtmReport): string {
  if (row !== "other") {
    return {
      linkedin: "LinkedIn", agent_sourcing: "Ashley 메일", jobs: "Jobs", seo: "SEO", threads: "Threads",
      instagram_content: "Instagram·콘텐츠", unknown: "출처 모름",
    }[row];
  }
  // 기타 names its biggest source, so a new one shows.
  const sources = new Map<string, number>();
  for (const signup of report.signups) {
    if (signup.row === "other") sources.set(signup.source, (sources.get(signup.source) ?? 0) + 1);
  }
  const [top] = [...sources].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return top ? `기타 (${top[0]}${sources.size > 1 ? " 등" : ""})` : "기타";
}

function channelMessage(input: DailyReportInput): SlackMessage {
  const { report } = input;
  const spans = reportSpans(report.date);
  const week = report.signups.filter(inSpan(spans.week));
  const previous = report.signups.filter(inSpan(spans.previous));
  const cohort = report.signups.filter(inSpan(spans.delegation));
  const yesterday = report.signups.filter((signup) => signup.date === report.date);

  const linkedinUsd = input.linkedinSlots === null ? null : (input.linkedinSlots * LINKEDIN_SLOT_USD_A_YEAR * 7) / 365;
  const ashleyUsd = sum(input.ashleyDays.filter((day) => day.day >= spans.week.from).map((day) => day.costUsd));
  const costs: Partial<Record<TalentGtmRowKey, number | null>> = { linkedin: linkedinUsd, agent_sourcing: ashleyUsd };

  const line = (label: string, usd: number | null | undefined, pick: (row: TalentGtmRowKey) => boolean) => {
    const of = (signups: typeof week) => signups.filter((signup) => pick(signup.row));
    const people = of(cohort);
    const delegated = people.filter((signup) => input.delegated.has(signup.userId)).length;
    return [
      label, count(of(yesterday).length), count(of(week).length), count(of(previous).length),
      usd != null && of(week).length ? money(usd / of(week).length) : NONE,
      people.length < DELEGATED_MIN_PEOPLE ? "표본 적음" : `${Math.round((delegated / people.length) * 100)}%`,
    ];
  };
  const visitors = sum(Object.values(report.visitors));
  const title = `Talent GTM · ${dayTitle(report.date)}`;
  return {
    text: `${title}: 어제 가입 ${count(yesterday.length)}명, 방문 ${count(visitors)}명`,
    blocks: [
      { type: "header", text: { type: "plain_text", text: title } },
      section(`어제 가입 *${count(yesterday.length)}명* · 방문 ${count(visitors)}명`),
      table([
        ["채널", "어제 가입", `최근 7일 가입 (${spanLabel(spans.week)})`, `그 전 7일 가입 (${spanLabel(spans.previous)})`, "가입 1명당", "3일 안 맡김"],
        ...TALENT_GTM_ROW_KEYS.map((row) => line(rowLabel(row, report), costs[row], (key) => key === row)),
        line("합계", linkedinUsd === null ? null : linkedinUsd + ashleyUsd, () => true),
      ], { total: true }),
      small([
        `LinkedIn 비용 = 공고 한 칸당 연 $${count(LINKEDIN_SLOT_USD_A_YEAR)} 가정 (${input.linkedinSlots === null ? "칸 수를 읽지 못함" : `${input.linkedinSlots}칸`})`,
        `3일 안 맡김 = ${spanLabel(spans.delegation)} 가입자 중 3일 안에 Harper에 지원을 맡긴 비율`,
      ].join("\n")),
    ],
  };
}

function dailyMessage({ report }: DailyReportInput): SlackMessage {
  const { week } = reportSpans(report.date);
  const days = Array.from({ length: 7 }, (_, index) => addTalentGtmDateDays(report.date, -index));
  const signups = report.signups.filter(inSpan(week));
  const line = (label: string, rows: typeof signups) => {
    const of = (...keys: TalentGtmRowKey[]) => count(rows.filter((signup) => keys.includes(signup.row)).length);
    return [
      label, count(rows.length), of("linkedin"), of("agent_sourcing"), of("jobs"), of("seo"),
      of("threads", "instagram_content", "other"), of("unknown"),
    ];
  };
  return {
    text: "날짜별 가입",
    blocks: [
      section("*날짜별 가입*"),
      table([
        ["날짜", "합계", "LinkedIn", "Ashley 메일", "Jobs", "SEO", "그 외", "출처 모름"],
        ...days.map((day) => line(dayLabel(day), signups.filter((signup) => signup.date === day))),
        line("합계", signups),
      ], { total: true }),
    ],
  };
}

function ashleyMessage(input: DailyReportInput): SlackMessage {
  const { report } = input;
  const spans = reportSpans(report.date);
  const signedUp = report.signups.filter((signup) => signup.row === "agent_sourcing");
  const facts = (span: { from: string; to: string }) => {
    const days = input.ashleyDays.filter((day) => day.day >= span.from && day.day <= span.to);
    const signups = signedUp.filter(inSpan(span)).length;
    const usd = sum(days.map((day) => day.costUsd));
    return { days, signups, usd, each: signups ? money(usd / signups) : NONE };
  };
  const week = facts(spans.week);
  const line = (label: string, days: readonly AshleyDay[], signups: number) => [
    label, ...(["sent", "opened", "newReplies"] as const).map((key) => count(sum(days.map((day) => day[key])))),
    count(signups), money(sum(days.map((day) => day.costUsd))),
  ];
  return {
    text: `Ashley 메일 · 최근 7일: 가입 1명당 ${week.each}`,
    blocks: [
      section(`*Ashley 메일 · 최근 7일*\n비용 ${money(week.usd)} ÷ 가입 ${count(week.signups)}명 = 1명당 *${week.each}* (그 전 7일 ${facts(spans.previous).each})`),
      table([
        ["날짜", "보낸 메일", "페이지 방문", "새 답장", "가입", "비용"],
        ...[...week.days].sort((a, b) => b.day.localeCompare(a.day)).map((day) => (
          line(dayLabel(day.day), [day], signedUp.filter((signup) => signup.date === day.day).length)
        )),
        line("합계", week.days, week.signups),
      ], { total: true }),
      // The two are counted differently on purpose, so say it where someone would compare them.
      small(`모두 그날 일어난 일 기준 · <${reportLink(input.origin, spans.week)}|/ops 하루별 성능>은 사람을 찾은 날 기준`),
    ],
  };
}

function jobsMessage({ report, origin }: DailyReportInput): SlackMessage {
  const visited = report.jobRows.filter((job) => job.uniqueUsers > 0 || job.signups > 0);
  const link = `<${new URL("/ops/gtm-plays?tab=6", origin).toString()}|공고 현황판에서 전체 보기>`;
  if (!visited.length) return { text: "공고별 유입 · 어제", blocks: [section("*공고별 유입 · 어제*\n방문이 있던 공고가 없어요."), small(link)] };
  const top = visited.slice(0, JOB_ROWS_MAX);
  return {
    text: "공고별 유입 · 어제",
    blocks: [
      section("*공고별 유입 · 어제*"),
      table([
        ["공고", "방문", "가입"],
        ...top.map((job) => [`${job.companyName} · ${job.roleTitle}`, count(job.uniqueUsers), count(job.signups)]),
      ]),
      small(`방문이 있던 공고 ${visited.length}개 중 위 ${top.length}개 · ${link}`),
    ],
  };
}

/** The report: the message in the channel, and the comments under it in order. */
export function dailyReportMessages(input: DailyReportInput): { main: SlackMessage; comments: SlackMessage[] } {
  return { main: channelMessage(input), comments: [dailyMessage(input), ashleyMessage(input), jobsMessage(input)] };
}
