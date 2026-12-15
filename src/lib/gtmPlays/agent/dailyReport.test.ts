import assert from "node:assert/strict";
import test from "node:test";
import type { TalentGtmReport, TalentGtmRowKey } from "@/lib/growthTalentGtmReport";
import { dailyReportMessages, reportLink, reportSpans, type AshleyDay, type SlackBlock } from "./dailyReport";

const DAYS = Array.from({ length: 14 }, (_, index) => `2026-12-${String(index + 1).padStart(2, "0")}`);
const ashleyDays: AshleyDay[] = DAYS.map((day) => ({ day, sent: 100, opened: 20, newReplies: 5, costUsd: 10 }));

function reportOf(signups: Array<[date: string, row: TalentGtmRowKey, count: number, source?: string]>): TalentGtmReport {
  return {
    date: "2026-12-14",
    jobRows: [
      { companyName: "Blockit", isPublished: true, roleTitle: "Engineer", signups: 3, slug: "a", uniqueUsers: 81 },
      { companyName: "Quiet", isPublished: true, roleTitle: "Engineer", signups: 0, slug: "b", uniqueUsers: 0 },
    ],
    signups: signups.flatMap(([date, row, count, source]) => Array.from({ length: count }, (_, index) => ({
      at: `${date}T01:00:00Z`, date, row, source: source ?? row, userId: `${date}-${row}-${source ?? ""}-${index}`,
    }))),
    visitors: { linkedin: 400, agent_sourcing: 2, jobs: 40, seo: 5, threads: 1, instagram_content: 1, other: 0, unknown: 0 },
  };
}

const cellText = (cell: unknown): string => {
  const value = cell as { text?: string; elements?: Array<{ elements: Array<{ text: string }> }> };
  return value.text ?? value.elements?.[0].elements[0].text ?? "";
};
const rowsOf = (blocks: SlackBlock[]) => (blocks.find((block) => block.type === "table")?.rows as unknown[][]).map((row) => row.map(cellText));
const context = (blocks: SlackBlock[]) => (blocks.at(-1) as { elements: Array<{ text: string }> }).elements[0].text;

const report = reportOf([
  ["2026-12-14", "linkedin", 5], ["2026-12-08", "linkedin", 15], ["2026-12-07", "linkedin", 12], ["2026-12-01", "linkedin", 3],
  ["2026-12-10", "agent_sourcing", 7], ["2026-12-02", "agent_sourcing", 2],
  ["2026-12-09", "other", 2, "jackandjill"], ["2026-12-09", "other", 1, "newsletter"], ["2026-12-14", "unknown", 4],
]);
const input = {
  report, ashleyDays, linkedinSlots: 31, origin: "https://matchharper.com",
  // 9 of the 27 LinkedIn signups of 12/5~12/11.
  delegated: new Set(report.signups.filter((signup) => signup.date === "2026-12-08").slice(0, 9).map((signup) => signup.userId)),
};

test("the spans: this week, the week before, and the latest 7 days whose signups had 3 days to delegate", () => {
  assert.deepEqual(reportSpans("2026-12-14"), {
    week: { from: "2026-12-08", to: "2026-12-14" },
    previous: { from: "2026-12-01", to: "2026-12-07" },
    delegation: { from: "2026-12-05", to: "2026-12-11" },
  });
});

test("the message: signups by channel next to the week before, cost per signup, n/a where no cost is known", () => {
  const { main } = dailyReportMessages(input);
  assert.equal(main.text, "Talent GTM · 12/14 (월): 어제 가입 9명, 방문 449명");
  assert.deepEqual(main.blocks[0], { type: "header", text: { type: "plain_text", text: "Talent GTM · 12/14 (월)" } });
  const rows = rowsOf(main.blocks);
  assert.deepEqual(rows[0], ["채널", "어제 가입", "최근 7일 가입 (12/8~12/14)", "그 전 7일 가입 (12/1~12/7)", "가입 1명당", "3일 안 맡김"]);
  // 31 slots × $1,600 × 7 ÷ 365 ÷ 20 signups; $70 ÷ 7.
  assert.deepEqual(rows[1], ["LinkedIn", "5", "20", "15", "$47.56", "33%"]);
  assert.deepEqual(rows[2], ["Ashley 메일", "0", "7", "2", "$10.00", "표본 적음"]);
  assert.deepEqual(rows[4], ["SEO", "0", "0", "0", "n/a", "표본 적음"]);
  assert.deepEqual(rows[7], ["기타 (jackandjill 등)", "0", "3", "0", "n/a", "표본 적음"]);
  assert.deepEqual(rows[8], ["출처 모름", "4", "4", "0", "n/a", "표본 적음"]);
  assert.deepEqual(rows[9], ["합계", "9", "34", "17", "$30.04", "24%"]);
  // No day-over-day percentages (Shaun 12/15).
  assert.doesNotMatch(JSON.stringify(main.blocks), /▲|▼|전일|지난주/);
  assert.match(context(main.blocks), /공고 한 칸당 연 \$1,600 가정 \(31칸\)\n3일 안 맡김 = 12\/5~12\/11 가입자 중/);
});

test("without the slot count, LinkedIn and the total have no cost instead of a wrong one", () => {
  const rows = rowsOf(dailyReportMessages({ ...input, linkedinSlots: null }).main.blocks);
  assert.equal(rows[1][4], "n/a");
  assert.equal(rows[2][4], "$10.00");
  assert.equal(rows[9][4], "n/a");
});

test("the comments: signups by day, Ashley's mails by the day things happened, the postings visited", () => {
  const { comments: [daily, ashley, jobs] } = dailyReportMessages(input);
  const days = rowsOf(daily.blocks);
  assert.equal(days.length, 9);
  assert.deepEqual(days[1], ["12/14 월", "9", "5", "0", "0", "0", "0", "4"]);
  assert.deepEqual(days[8], ["합계", "34", "20", "7", "0", "0", "3", "4"]);

  const mails = rowsOf(ashley.blocks);
  assert.deepEqual(mails[5], ["12/10 목", "100", "20", "5", "7", "$10.00"]);
  assert.deepEqual(mails[8], ["합계", "700", "140", "35", "7", "$70.00"]);
  assert.match(JSON.stringify(ashley.blocks[0]), /비용 \$70\.00 ÷ 가입 7명 = 1명당 \*\$10\.00\* \(그 전 7일 \$35\.00\)/);
  assert.ok(context(ashley.blocks).includes(reportLink("https://matchharper.com", { from: "2026-12-08", to: "2026-12-14" })));

  assert.deepEqual(rowsOf(jobs.blocks), [["공고", "방문", "가입"], ["Blockit · Engineer", "81", "3"]]);
  assert.match(context(jobs.blocks), /방문이 있던 공고 1개 중 위 1개/);
});
