import assert from "node:assert/strict";
import test from "node:test";
import { buildFirstMailsView, firstMailCell, firstMailTotal, recipientKind, stillCounting, type FirstMailFact } from "./firstMails";

const today = "2026-12-14";
const fact = (over: Partial<FirstMailFact>): FirstMailFact => ({
  email: "ashley@talentharper.com", day: "2026-12-10", kind: "gmail", sent: 0, visited: 0, replied: 0, unsubscribed: 0, bounced: 0, ...over,
});

test("recipient kinds: Gmail, other free mail, the rest is a company address", () => {
  assert.equal(recipientKind("Kim@Gmail.com "), "gmail");
  assert.equal(recipientKind("kim@googlemail.com"), "gmail");
  assert.equal(recipientKind("kim@naver.com"), "webmail");
  assert.equal(recipientKind("kim@qq.com"), "webmail");
  assert.equal(recipientKind("kim@toss.im"), "company");
  assert.equal(recipientKind("kim@mail.naver.com"), "company", "subdomains are not the provider's");
});

test("the 14 days: domain totals, then each mailbox; cells per recipient kind", () => {
  const view = buildFirstMailsView([
    fact({ day: "2026-12-10", sent: 159, visited: 25, replied: 13 }),
    fact({ day: "2026-12-11", sent: 200, visited: 4 }),
    fact({ day: "2026-12-11", kind: "company", sent: 28, visited: 4, replied: 1 }),
    fact({ email: "ashleykim@talentharper.com", day: "2026-12-11", sent: 20, visited: 1, bounced: 1 }),
    fact({ email: "ashley@matchharper.com", day: "2026-12-11", kind: "webmail", sent: 6, visited: 2 }),
    fact({ day: "2026-11-30", sent: 99 }),
  ], ["ashley@matchharper.com", "ashley@talentharper.com", "ashleykim@talentharper.com"], today);
  assert.equal(view.days.length, 14);
  assert.equal(view.days[0], "2026-12-01");
  assert.equal(view.dayLabels[13], "12/14");
  assert.deepEqual(view.rows.map((row) => [row.label, row.child, row.sub]), [
    ["matchharper.com", false, "메일함 ashley@matchharper.com"],
    ["talentharper.com", false, "메일함 2개 합계"],
    ["ashley@talentharper.com", true, ""],
    ["ashleykim@talentharper.com", true, ""],
  ]);
  const talent = view.rows[1];
  const dec11 = view.days.indexOf("2026-12-11");
  assert.deepEqual(talent.counts.gmail[dec11], { sent: 220, visited: 5, replied: 0, unsubscribed: 0, bounced: 1 });
  assert.equal(talent.counts.all[dec11].sent, 248);
  assert.equal(talent.counts.company[dec11].visited, 4);
  assert.equal(talent.counts.all.reduce((sum, c) => sum + c.sent, 0), 407, "11/30 is outside the 14 days");
  assert.deepEqual(firstMailCell(talent.counts.gmail[dec11], "visited"), { text: "2.3%", sub: "5 / 220통", muted: false });
  assert.deepEqual(firstMailCell(talent.counts.gmail[dec11], "sent"), { text: "220", sub: "통", muted: false });
  assert.deepEqual(firstMailCell(talent.counts.webmail[dec11], "visited"), { text: "—", sub: "", muted: true });
});

test("windows still open are marked and left out of the total", () => {
  assert.equal(stillCounting("visited", "2026-12-13", today), true);
  assert.equal(stillCounting("visited", "2026-12-12", today), false);
  assert.equal(stillCounting("replied", "2026-12-12", today), true);
  assert.equal(stillCounting("bounced", "2026-12-14", today), false);
  assert.deepEqual(firstMailCell({ sent: 10, visited: 1, replied: 0, unsubscribed: 0, bounced: 0 }, "visited", true),
    { text: "10.0%", sub: "1 / 10통 · 셈 중", muted: true });
  const view = buildFirstMailsView([
    fact({ day: "2026-12-11", sent: 100, visited: 20, replied: 4 }),
    fact({ day: "2026-12-13", sent: 100, visited: 1, replied: 0, bounced: 2 }),
  ], [], today);
  const row = view.rows[0].counts.all;
  assert.equal(firstMailTotal(row, view.days, today, "visited").text, "20.0%");
  assert.equal(firstMailTotal(row, view.days, today, "replied").text, "4.0%");
  assert.equal(firstMailTotal(row, view.days, today, "bounced").sub, "2 / 200통");
});

test("seed checks show under their mailbox's day, latest of the day, none on a several-mailbox domain total", () => {
  const view = buildFirstMailsView([], ["a@talentharper.com", "b@talentharper.com", "c@matchharper.com"], "2026-12-20", [
    { email: "a@talentharper.com", day: "2026-12-18", at: "2026-12-18T01:00:00Z", inbox: 3, total: 6, spam: 3, shape: "styled" },
    { email: "a@talentharper.com", day: "2026-12-18", at: "2026-12-18T05:00:00Z", inbox: 5, total: 6, spam: 1, shape: "plain" },
    { email: "c@matchharper.com", day: "2026-12-19", at: "2026-12-19T05:00:00Z", inbox: 2, total: 6, spam: 2, shape: "plain", experiment: true },
  ]);
  const at = (key: string) => view.rows.find((row) => row.key === key)!;
  const i18 = view.days.indexOf("2026-12-18");
  const i19 = view.days.indexOf("2026-12-19");
  assert.deepEqual(at("first:a@talentharper.com").seeds[i18], { text: "시드 5/6", alert: false });
  assert.equal(at("first:talentharper.com").seeds.every((cell) => cell === null), true);
  assert.deepEqual(at("first:matchharper.com").seeds[i19], { text: "시드 2/6 시험", alert: true });
  assert.equal(at("first:b@talentharper.com").seeds[i18], null);
});
