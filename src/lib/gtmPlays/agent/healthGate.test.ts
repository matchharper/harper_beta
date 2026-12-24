import assert from "node:assert/strict";
import test from "node:test";
import { domainsToStop, mailboxHealthReason, type MailboxHealthStats, type RateWindow } from "./healthGate";
import type { SeedCheckSummary } from "./seedChecks";

const window = (recentSent: number, recentHits: number, baseSent: number, baseHits: number): RateWindow => ({ recentSent, recentHits, baseSent, baseHits });
const healthy = (): MailboxHealthStats => ({
  visit: window(40, 8, 200, 40), unsubscribe: { sent: 100, unsubscribed: 1 }, reply: window(150, 6, 300, 12),
});
const seed = (over: Partial<SeedCheckSummary> = {}): SeedCheckSummary => ({
  id: "c", mailbox: "ashley@talentharper.com", shape: "styled", seedlist: 1, status: "done", sentCount: 28, error: null,
  createdAt: "2026-12-15T01:00:00.000Z", completedAt: "2026-12-15T02:00:00.000Z", total: 6, inbox: 6, tabs: 0, spam: 0, missing: 0, ...over,
});
const reason = (stats: MailboxHealthStats, extra: Partial<Parameters<typeof mailboxHealthReason>[0]> = {}) =>
  mailboxHealthReason({ mailbox: "ashley@talentharper.com", stats, ...extra });

test("a healthy mailbox has no reason", () => {
  assert.equal(reason(healthy()), null);
  assert.equal(reason(healthy(), { seed: seed({ inbox: 5, spam: 1 }) }), null);
});

test("2 or more personal Gmail seeds in the spam folder stop it", () => {
  assert.equal(reason(healthy(), { seed: seed({ inbox: 4, spam: 2 }) }), "메일함 ashley@talentharper.com 건강 신호 · 시드 점검에서 개인 Gmail 6개 중 2개가 스팸함");
  assert.equal(reason(healthy(), { seed: seed({ status: "waiting", spam: 3 }) }), null, "a check not finished does not count");
});

test("page visits: under half of the 7 days before, with 30 mails; fewer recent mails are judged by the domain", () => {
  const dropped = { ...healthy(), visit: window(60, 1, 200, 40) }; // 1.7% vs 20%: the spam folder (12/11: 2%)
  assert.match(reason(dropped) ?? "", /개인 Gmail 페이지 방문율이 최근 2일 1\.7% \(직전 7일 20\.0%의 절반 아래\)/);
  // 33% before (12/15-12/21), 37 recent mails (a warming mailbox's 2 days): the spam folder shows, a quiet day does not.
  assert.match(reason({ ...healthy(), visit: window(37, 2, 150, 50) }) ?? "", /페이지 방문율이 최근 2일 5\.4%/);
  assert.equal(reason({ ...healthy(), visit: window(37, 5, 150, 50) }), null, "13.5% is under half of 33%, but 5 of 37 may be chance");
  assert.equal(reason({ ...healthy(), visit: window(40, 3, 200, 40) }), null, "7.5% of 40 may be chance");
  assert.equal(reason({ ...healthy(), visit: window(40, 5, 200, 40) }), null, "12.5% is not under half of 20%");
  const few = { ...healthy(), visit: window(10, 0, 200, 40) };
  assert.equal(reason(few), null, "fewer than 30 and no domain numbers: no judgment");
  assert.match(reason(few, { domainVisit: window(60, 1, 400, 80) }) ?? "", /도메인 전체 개인 Gmail 페이지 방문율/);
  assert.equal(reason(few, { domainVisit: window(60, 12, 400, 80) }), null);
  assert.equal(reason({ ...healthy(), visit: window(40, 0, 20, 10) }), null, "fewer than 30 before: no judgment");
  assert.equal(reason({ ...healthy(), visit: window(40, 0, 200, 0) }), null, "no visits before either: no drop");
});

test("opt-outs over 3% of the last 7 days beyond chance, with 50 mails", () => {
  assert.match(reason({ ...healthy(), unsubscribe: { sent: 100, unsubscribed: 7 } }) ?? "", /최근 7일 수신 거부 7\.0% \(7\/100통\)/);
  assert.equal(reason({ ...healthy(), unsubscribe: { sent: 100, unsubscribed: 3 } }), null, "3% is not over 3%");
  assert.equal(reason({ ...healthy(), unsubscribe: { sent: 61, unsubscribed: 2 } }), null, "2 of 61 (3.3%) may be chance");
  assert.equal(reason({ ...healthy(), unsubscribe: { sent: 100, unsubscribed: 5 } }), null, "5 of 100 may be chance");
  assert.equal(reason({ ...healthy(), unsubscribe: { sent: 40, unsubscribed: 10 } }), null, "fewer than 50 mails");
});

test("replies within 48 hours under a third of the 14 days before, with 100 mails on both sides", () => {
  assert.match(reason({ ...healthy(), reply: window(150, 0, 300, 24) }) ?? "", /48시간 안 답장률이 최근 7일 0\.0% \(직전 14일 8\.0%의 1\/3 아래\)/);
  assert.equal(reason({ ...healthy(), reply: window(150, 2, 300, 12) }), null, "1.3% is not under a third of 4%");
  assert.equal(reason({ ...healthy(), reply: window(150, 1, 300, 12) }), null, "1 of 150 against 4% may be chance");
  assert.equal(reason({ ...healthy(), reply: window(90, 0, 300, 12) }), null, "fewer than 100 recent mails");
});

test("several signs are said together", () => {
  const text = reason({ ...healthy(), unsubscribe: { sent: 100, unsubscribed: 8 } }, { seed: seed({ inbox: 3, spam: 3 }) }) ?? "";
  assert.equal(text.split(" · ").length, 3);
});

test("a domain stops when half or more of its mailboxes are stopped by a brake", () => {
  const at = Date.parse("2026-12-15T01:00:00Z");
  const stops = domainsToStop([
    { email: "a@talentharper.com", brakedAt: at, since: null, on: false },
    { email: "b@talentharper.com", brakedAt: null, since: null, on: true },
    { email: "c@talentharper.com", brakedAt: null, since: null, on: false },
    { email: "ashley@matchharper.com", brakedAt: null, since: null, on: true },
  ]);
  assert.deepEqual([...stops.keys()], []);
  const half = domainsToStop([
    { email: "a@talentharper.com", brakedAt: at, since: null, on: false },
    { email: "b@talentharper.com", brakedAt: null, since: null, on: true },
    { email: "ashley@matchharper.com", brakedAt: null, since: null, on: true },
  ]);
  assert.deepEqual([...half.keys()], ["talentharper.com"]);
  assert.deepEqual(half.get("talentharper.com")?.on, ["b@talentharper.com"]);
  assert.equal(half.get("talentharper.com")?.reason, "talentharper.com 메일함 2개 중 1개가 자동으로 멈춰서, 이 도메인의 나머지 메일함도 멈췄어요");
});

test("a mailbox Ops turned on again after the domain stopped stays on until another one is stopped after that", () => {
  const at = Date.parse("2026-12-15T01:00:00Z");
  const later = Date.parse("2026-12-15T05:00:00Z");
  const list = (otherAt: number) => [
    { email: "a@talentharper.com", brakedAt: at, since: null, on: false },
    { email: "b@talentharper.com", brakedAt: otherAt, since: null, on: false },
    { email: "c@talentharper.com", brakedAt: null, since: Date.parse("2026-12-15T03:00:00Z"), on: true },
  ];
  assert.equal(domainsToStop(list(at)).size, 0);
  assert.deepEqual(domainsToStop(list(later)).get("talentharper.com")?.on, ["c@talentharper.com"]);
  assert.equal(domainsToStop([{ email: "a@talentharper.com", brakedAt: at, since: null, on: false }]).size, 0, "nothing left on");
});
