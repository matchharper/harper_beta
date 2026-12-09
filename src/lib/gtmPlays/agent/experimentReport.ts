/**
 * #5 A/B results in Slack (Shaun 12/9: "결과는 슬랙알림으로 (나 태그해서)"): when a test of agent/experiments.ts is over,
 * one message in #gtm-talent tags Shaun with what each arm got. Pure: experimentReport.server.ts reads the mails and
 * posts; the tests check the numbers and the words.
 *
 * - Each mail counts what happened within MATURE_HOURS of it (the last mails count like the first). 가입 is the Harper
 *   account its link made (or claimed), 클릭 the page it links to opened, 답장 a reply, 수신거부 an opt-out or a bounce.
 * - The verdict is 가입률 first (what the tests are for), then 클릭률, with a 95% range of the difference; "구분되지 않음"
 *   when the range holds 0. Arms are compared on the mails that took them, nothing else.
 */
import type { AgentExperiment } from "./experiments";
import { UNKNOWN_ABROAD_HOURS, sendZoneOf } from "./sendZones";

export type ExperimentMail = {
  personId: string;
  /** The arm the mail's "sent" line kept for this test; null before the test (or outside it). */
  arm: string | null;
  sentAt: string;
  /** The zone the sent line kept (agent/sendZones.ts zoneLabel); null for mails sent before it was kept. */
  tz: string | null;
  location: string | null;
  language: "ko" | "en" | null;
  clickedAt: string | null;
  signedUpAt: string | null;
  repliedAt: string | null;
  /** Opted out (link or reply) or the mail bounced or was reported. */
  lost: boolean;
};

export type ArmNumbers = { sent: number; clicked: number; signedUp: number; replied: number; lost: number };

const HOUR_MS = 3_600_000;

/** Whether `at` came within `hours` of the mail. */
function within(sentAt: string, at: string | null, hours: number): boolean {
  if (!at) return false;
  const gap = Date.parse(at) - Date.parse(sentAt);
  return Number.isFinite(gap) && gap >= -HOUR_MS && gap <= hours * HOUR_MS;
}

/** One group's numbers (each mail's reactions within `hours`). */
export function numbersOf(mails: readonly ExperimentMail[], hours: number): ArmNumbers {
  return mails.reduce<ArmNumbers>((sum, mail) => ({
    sent: sum.sent + 1,
    clicked: sum.clicked + (within(mail.sentAt, mail.clickedAt, hours) || within(mail.sentAt, mail.signedUpAt, hours) ? 1 : 0),
    signedUp: sum.signedUp + (within(mail.sentAt, mail.signedUpAt, hours) ? 1 : 0),
    replied: sum.replied + (within(mail.sentAt, mail.repliedAt, hours) ? 1 : 0),
    lost: sum.lost + (mail.lost ? 1 : 0),
  }), { sent: 0, clicked: 0, signedUp: 0, replied: 0, lost: 0 });
}

/** Φ(z): the standard normal's distribution (Abramowitz-Stegun 26.2.17, error under 1e-7). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp(-z * z / 2);
  const tail = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - tail : tail;
}

/**
 * B's rate less A's (x of n each), its 95% range (normal approximation) and the two-sided p of "no difference" (pooled);
 * null when either side has no mail.
 */
export function rateDifference(a: { x: number; n: number }, b: { x: number; n: number }): { diff: number; low: number; high: number; p: number } | null {
  if (!a.n || !b.n) return null;
  const pa = a.x / a.n;
  const pb = b.x / b.n;
  const diff = pb - pa;
  const se = Math.sqrt((pa * (1 - pa)) / a.n + (pb * (1 - pb)) / b.n);
  const pooled = (a.x + b.x) / (a.n + b.n);
  const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / a.n + 1 / b.n));
  const p = sePooled > 0 ? 2 * (1 - normalCdf(Math.abs(diff) / sePooled)) : 1;
  return { diff, low: diff - 1.96 * se, high: diff + 1.96 * se, p };
}

const percent = (x: number, n: number) => (n ? `${((x / n) * 100).toFixed(1)}%` : "–");
const points = (value: number) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}%p`;

/** "가입률 B가 2.1%p 높아요 (95% 범위 +0.3~+3.9%p)" or "…차이는 우연과 구분되지 않아요 (…)". */
export function differenceLine(metric: string, labels: { a: string; b: string }, a: { x: number; n: number }, b: { x: number; n: number }): string {
  const diff = rateDifference(a, b);
  if (!diff) return `${metric}: 비교할 메일이 없어요`;
  const range = `95% 범위 ${points(diff.low)}~${points(diff.high)}`;
  if (diff.low > 0) return `${metric}: ${labels.b}가 ${points(diff.diff).replace("+", "")} 높아요 (${range})`;
  if (diff.high < 0) return `${metric}: ${labels.a}가 ${points(-diff.diff).replace("+", "")} 높아요 (${range})`;
  return `${metric}: 차이 ${points(diff.diff)}는 우연과 구분되지 않아요 (${range})`;
}

export type SlackBlock = Record<string, unknown>;
const cell = (text: string) => ({ type: "raw_text", text });

/** "12/10~12/23" (Korea-time days of the test). */
export function spanLabel(test: Pick<AgentExperiment, "from" | "days">): string {
  const start = new Date(`${test.from}T00:00:00Z`);
  const end = new Date(start.getTime() + (test.days - 1) * 86_400_000);
  const label = (day: Date) => `${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
  return `${label(start)}~${label(end)}`;
}

/**
 * The message of a two-arm test (first mail copy, posting form): the arms' numbers as a table, then 가입률 and 클릭률's
 * differences, and what goes out now (the fallback arm) until Shaun decides.
 */
export function armTestMessage(args: {
  test: AgentExperiment; numbers: Record<string, ArmNumbers>; mention: string; hours: number;
}): { text: string; blocks: SlackBlock[] } {
  const { test } = args;
  const [first, second] = test.arms;
  const a = args.numbers[first.arm] ?? numbersOf([], args.hours);
  const b = args.numbers[second.arm] ?? numbersOf([], args.hours);
  const title = `[gtm agent · ${test.title} 결과]`;
  const rows = test.arms.map((arm) => {
    const n = args.numbers[arm.arm] ?? numbersOf([], args.hours);
    return [arm.label, String(n.sent), `${n.clicked} (${percent(n.clicked, n.sent)})`, `${n.signedUp} (${percent(n.signedUp, n.sent)})`,
      `${n.replied} (${percent(n.replied, n.sent)})`, `${n.lost} (${percent(n.lost, n.sent)})`];
  });
  const labels = { a: first.arm.toUpperCase(), b: second.arm.toUpperCase() };
  const verdict = [
    differenceLine("가입률", labels, { x: a.signedUp, n: a.sent }, { x: b.signedUp, n: b.sent }),
    differenceLine("클릭률", labels, { x: a.clicked, n: a.sent }, { x: b.clicked, n: b.sent }),
  ];
  const fallback = test.arms.find((arm) => arm.arm === test.fallback)?.label ?? test.fallback;
  const intro = `${args.mention} ${spanLabel(test)}에 보낸 메일을 반씩 나눠 비교했어요 (각 메일 ${args.hours}시간 안의 반응).`;
  const after = `지금은 ${fallback}으로 보내고 있어요. 바꿀지 정해 주시면 반영할게요.`;
  const text = `${title} ${verdict[0]}`;
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${title}*\n${intro}` } },
      {
        type: "table",
        column_settings: [{ align: "left" }, { align: "right" }, { align: "right" }, { align: "right" }, { align: "right" }, { align: "right" }],
        rows: [["안", "보냄", "클릭", "가입", "답장", "수신거부·반송"], ...rows].map((line) => line.map(cell)),
      },
      { type: "section", text: { type: "mrkdwn", text: [...verdict.map((line) => `• ${line}`), after].join("\n") } },
    ],
  };
}

/**
 * The region a mail's zone is in, for the send-time report: the zone its sent line kept, else (mails before it was
 * kept) the one its place and language read as now (agent/sendZones.ts sendZoneOf).
 */
export function regionOf(mail: Pick<ExperimentMail, "tz" | "location" | "language">): "korea" | "north_america" | "india" | "europe_africa" | "other_abroad" | "unknown" {
  let zone: string | null;
  if (mail.tz) {
    zone = mail.tz === "unknown" ? null : mail.tz;
  } else {
    const read = sendZoneOf({ location: mail.location, language: mail.language });
    zone = read.kind === "korea" ? "Asia/Seoul" : read.kind === "abroad" ? read.zone : null;
  }
  if (zone === "Asia/Seoul") return "korea";
  if (!zone) return "unknown";
  if (/^America\/(?:New_York|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Toronto|Vancouver|Edmonton|Winnipeg|Mexico_City)$|^Pacific\/Honolulu$/.test(zone)) return "north_america";
  if (zone === "Asia/Kolkata") return "india";
  if (/^(?:Europe|Africa)\//.test(zone)) return "europe_africa";
  return "other_abroad";
}

export const REGION_LABELS: Record<ReturnType<typeof regionOf>, string> = {
  korea: "한국", north_america: "북미", india: "인도", europe_africa: "유럽·아프리카", other_abroad: "그 밖의 해외", unknown: "장소 모름(영어)",
};

/**
 * The send-time message: per region abroad, the 4 weeks before (Korea time 9~21 for everyone) against the test's arms
 * (their own morning and late afternoon; with no place, Korea time 21~23), 가입률 (클릭률), then the differences where
 * a region has mails on both sides.
 */
export function sendTimeMessage(args: {
  test: AgentExperiment; before: Record<string, ArmNumbers>; during: Record<string, Record<string, ArmNumbers>>; mention: string; hours: number;
}): { text: string; blocks: SlackBlock[] } {
  const { test } = args;
  const title = `[gtm agent · ${test.title} 결과]`;
  const regions = ["north_america", "india", "europe_africa", "other_abroad", "unknown"] as const;
  const empty = numbersOf([], args.hours);
  const show = (n: ArmNumbers) => (n.sent ? `${n.signedUp}/${n.sent} ${percent(n.signedUp, n.sent)} (클릭 ${percent(n.clicked, n.sent)})` : "–");
  const rows = regions.map((region) => {
    const during = args.during[region] ?? {};
    return [REGION_LABELS[region], show(args.before[region] ?? empty), ...test.arms.map((arm) => show(during[arm.arm] ?? empty))];
  });
  const verdict: string[] = [];
  for (const region of regions) {
    const before = args.before[region] ?? empty;
    const during = args.during[region] ?? {};
    const primary = during[test.arms[0].arm] ?? empty;
    const comparison = during[test.arms[1]?.arm ?? ""] ?? empty;
    if (before.sent && primary.sent) {
      verdict.push(`${REGION_LABELS[region]} ${differenceLine("가입률", { a: "이전", b: test.arms[0].label }, { x: before.signedUp, n: before.sent }, { x: primary.signedUp, n: primary.sent })}`);
    }
    if (primary.sent && comparison.sent) {
      verdict.push(`${REGION_LABELS[region]} ${differenceLine("가입률", { a: test.arms[0].label, b: test.arms[1].label }, { x: primary.signedUp, n: primary.sent }, { x: comparison.signedUp, n: comparison.sent })}`);
    }
  }
  const intro = [
    `${args.mention} ${spanLabel(test)}부터 해외 수신자는 현지 시간에 맞춰 보냈어요. 이전 4주(모두 한국 시간 9~21시)와 비교했어요 (각 메일 ${args.hours}시간 안의 반응, 가입/보냄).`,
    `장소를 모르는 영어 메일은 나누지 않고 한국 시간 ${UNKNOWN_ABROAD_HOURS.start}~${UNKNOWN_ABROAD_HOURS.end}시에 보냈어요 (첫 칸에 적었어요).`,
  ].join("\n");
  const fallback = test.arms.find((arm) => arm.arm === test.fallback)?.label ?? test.fallback;
  return {
    text: `${title} ${verdict[0] ?? "비교할 메일이 아직 적어요"}`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${title}*\n${intro}` } },
      {
        type: "table",
        column_settings: [{ align: "left" }, { align: "right" }, ...test.arms.map(() => ({ align: "right" }))],
        rows: [["지역", "이전 4주", ...test.arms.map((arm) => arm.label)], ...rows].map((line) => line.map(cell)),
      },
      {
        type: "section",
        text: { type: "mrkdwn", text: [...(verdict.length ? verdict : ["비교할 메일이 아직 적어요"]).map((line) => `• ${line}`), `지금은 모두 ${fallback}에 보내고 있어요. 바꿀지 정해 주시면 반영할게요.`].join("\n") },
      },
    ],
  };
}
