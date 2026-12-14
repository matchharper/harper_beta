import assert from "node:assert/strict";
import test from "node:test";
import { NO_NUMBER_NOTE } from "../agent/postmaster";
import { buildMailStatusView, estimatedReports, periodDays, worstWindow, type MailStatusFacts, type MatrixCell } from "./model";

const days = periodDays("2026-11-27", "2026-12-03");

function facts(over: Partial<MailStatusFacts> = {}): MailStatusFacts {
  return {
    period: { from: "2026-11-27", to: "2026-12-03", label: "최근 7일" },
    today: "2026-12-03",
    mailboxes: [
      { email: "ashley@matchharper.com", domain: "matchharper.com", provider: "resend" },
      { email: "ashley@talentharper.com", domain: "talentharper.com", provider: "gmail" },
    ],
    resend: [
      { day: "2026-11-28", domain: "matchharper.com", mailbox: false, sent: 1000, bounced: 2, complained: 1 },
      { day: "2026-11-28", domain: "matchharper.com", mailbox: true, sent: 100, bounced: 1, complained: 0 },
      { day: "2026-12-01", domain: "matchharper.com", mailbox: false, sent: 900, bounced: 3, complained: 0 },
    ],
    resendSince: "2026-11-04",
    gtm: [
      { email: "ashley@matchharper.com", day: "2026-11-28", sent: 100, bounced: 1, complained: 0, unsubscribed: 2 },
      { email: "ashley@matchharper.com", day: "2026-11-29", sent: 60, bounced: 4, complained: 2, unsubscribed: 0 },
      { email: "ashley@talentharper.com", day: "2026-12-02", sent: 10, bounced: 0, complained: 0, unsubscribed: 0 },
    ],
    serviceUnsubscribed: [{ day: "2026-12-02", n: 3 }],
    serviceLinked: [{ day: "2026-12-01", n: 600 }],
    gmail: {
      "matchharper.com": {
        status: "ok", domain: "matchharper.com",
        days: [{ day: "2026-11-27", rate: 0 }, { day: "2026-11-28", rate: 0.0099 }, { day: "2026-11-30", rate: 0 }],
        period: { from: "2026-11-27", to: "2026-12-03", label: "최근 7일", rate: 0.0023 },
      },
      "talentharper.com": { status: "ok", domain: "talentharper.com", days: [] },
    },
    gmailSent: [],
    firstMails: [],
    ...over,
  };
}

const cell = (c: MatrixCell) => (c.kind === "na" ? "n/a" : [c.value, c.status?.text ?? "", c.measure, c.limit ?? ""].join(" | "));

test("the matrix: domain, its service mail and its mailbox, then the Gmail API domain", () => {
  const view = buildMailStatusView(facts());
  assert.deepEqual(view.rows.map((row) => [row.label, row.child]), [
    ["matchharper.com", false], ["서비스 메일", true], ["ashley@matchharper.com", true], ["talentharper.com", false],
  ]);
  const [domain, service, mailbox, talent] = view.rows;
  assert.equal(cell(domain.cells[0]), "0.30% | 통과 | 6 / 2,000통 | Resend 기준: 4% 미만 유지");
  assert.equal(cell(domain.cells[1]), "0.23% | 넘음 1일 | 가장 높은 하루: 11/28 0.99% | Google 기준: 하루 0.3% 미만 유지");
  assert.equal(cell(domain.cells[2]), "0.05% | 통과 | 1건 / 2,000통 | Resend 기준: 0.08% 미만 유지");
  // 수신거부: service unsubscribes and the mailbox's, over the mails that carried a link.
  assert.equal(cell(domain.cells[3]), "0.66% |  | 5 / 760통 | ");
  assert.equal(service.sub, "matchharper.com에서 ashley@ 말고 보낸 모든 메일");
  assert.equal(cell(service.cells[0]), "0.26% |  | 5 / 1,900통 | ");
  assert.equal(service.cells[1].kind, "na");
  // The brake judges the mailbox's worst 7 days (here the whole week: 5 of 160, 2 reports).
  assert.equal(cell(mailbox.cells[0]), "3.13% | 넘음: 11/27~12/3 3.13% | 5 / 160통 | 하퍼 기준: 7일 3% 미만 유지");
  assert.equal(cell(mailbox.cells[2]), "1.25% | 넘음: 11/27~12/3 2건 | 2건 / 160통 | 하퍼 기준: 7일 2건 미만 유지");
  assert.equal(talent.sub, "Gmail API로 보낸 모든 메일 (ashley@talentharper.com)");
  assert.equal(cell(talent.cells[0]), "0.00% | 판단 불가 | 0 / 10통 · 7일 50통부터 판단 | 하퍼 기준: 7일 3% 미만 유지");
  assert.equal(cell(talent.cells[1]), `값 없음 | 판단 불가 | ${NO_NUMBER_NOTE} | Google 기준: 하루 0.3% 미만 유지`);
  assert.equal(talent.cells[2].kind, "na");
});

test("days without Resend records say so and offer the 30-day fill", () => {
  const view = buildMailStatusView(facts({ resend: [], resendSince: null }));
  assert.equal(cell(view.rows[0].cells[0]), "— | 판단 불가 | 기록 없음 | Resend 기준: 4% 미만 유지");
  assert.equal(view.backfillOffered, true);
  assert.match(view.notes[0], /기록이 아직 없어요/);
  const later = buildMailStatusView(facts({ resendSince: "2026-12-01" }));
  assert.match(later.notes[0], /12\/1부터/);
  assert.equal(later.charts[1].series[0].values[1], null, "11/28 is before the records start");
  assert.equal(buildMailStatusView(facts()).backfillOffered, false);
});

test("charts: Gmail by Google's days (pending vs no value), bounces on the day sent; the table is newest first", () => {
  const view = buildMailStatusView(facts());
  const [gmail, bounce] = view.charts;
  assert.deepEqual(gmail.series.map((s) => s.name), ["matchharper.com", "talentharper.com"]);
  assert.deepEqual(gmail.series[0].values, [0, 0.0099, null, 0, null, null, null]);
  assert.deepEqual(gmail.tips[2].map((t) => t.value), ["값 없음", "값 없음"]);
  assert.deepEqual(gmail.tips[4].map((t) => t.value), ["아직", "아직"], "12/1 comes after Google's newest day");
  assert.deepEqual(gmail.tips[6].map((t) => t.value), ["아직", "아직"]);
  assert.deepEqual(bounce.series[0].values.map((v) => (v === null ? null : Number(v.toFixed(4)))), [null, 0.0027, null, null, 0.0033, null, null]);
  assert.deepEqual(bounce.tips[0].map((t) => t.value), ["보낸 메일 없음", "보낸 메일 없음"]);
  assert.deepEqual(bounce.lines.map((l) => l.value), [0.04, 0.03]);
  assert.equal(view.table.rows[0].day, "12/3 (목)");
  assert.deepEqual(view.table.heads, ["Gmail · matchharper.com", "Gmail · talentharper.com", "반송 · matchharper.com", "반송 · talentharper.com"]);
  const nov28 = view.table.rows.find((row) => row.day.startsWith("11/28"));
  assert.deepEqual(nov28?.cells.map((c) => [c.text, c.over]), [["0.99%", true], ["값 없음", false], ["0.27% · 3 / 1,100통", false], ["보낸 메일 없음", false]]);
  assert.equal(view.dayNames[0], "11/27 (금)");
});

test("the worst window needs 50 mails for bounces and counts reports as they are", () => {
  const counts = days.map(() => ({ sent: 10, bounced: 1, complained: 0, unsubscribed: 0 }));
  assert.equal(worstWindow(days, counts, "bounced")?.rate, 7 / 70);
  assert.equal(worstWindow(days.slice(0, 3), counts.slice(0, 3), "bounced"), null);
  assert.equal(worstWindow(days, counts, "complained")?.n, 0);
});

test("추정 신고: a day's rate × that UTC day's mail to Gmail, an upper bound; 값 없음 is explained", () => {
  assert.equal(estimatedReports(0.0046, 1255), 6);
  assert.equal(estimatedReports(0.0001, 100), 1, "a rate above 0 is at least one report");
  assert.equal(estimatedReports(0, 1000), null);
  assert.equal(estimatedReports(0.004, undefined), null);
  const view = buildMailStatusView(facts({
    gmailSent: [
      { day: "2026-11-28", domain: "matchharper.com", n: 900 },
      { day: "2026-11-28", domain: "matchharper.com", n: 100 },
      { day: "2026-11-29", domain: "talentharper.com", n: 180 },
    ],
  }));
  assert.match((view.rows[0].cells[1] as { measure: string }).measure, /기간 추정 신고 최대 10건$/);
  const nov28 = view.table.rows.find((row) => row.day.startsWith("11/28"));
  assert.equal(nov28?.cells[0].text, "0.99% · 추정 신고 최대 10건");
  const gmail = view.charts[0];
  assert.equal(gmail.tips[1][0].detail, "추정 신고 최대 10건 (Gmail로 1,000통)");
  assert.equal(gmail.tips[2][1].detail, "Gmail로 180통", "a day without a number still shows the volume");
  assert.ok(view.notes.some((note) => note === `Gmail 스팸 신고율 값 없음 (matchharper.com, talentharper.com): ${NO_NUMBER_NOTE}`));
});
