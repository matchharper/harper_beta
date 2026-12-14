import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_MAIL_COPY_TEST, SEND_TIME_TEST } from "./experiments";
import {
  armTestMessage, differenceLine, normalCdf, numbersOf, rateDifference, regionOf, sendTimeMessage, spanLabel, type ExperimentMail,
} from "./experimentReport";

const mail = (patch: Partial<ExperimentMail> = {}): ExperimentMail => ({
  personId: "p", arm: null, sentAt: "2026-12-10T01:00:00Z", tz: null, location: null, language: "ko",
  clickedAt: null, signedUpAt: null, repliedAt: null, lost: false, ...patch,
});

test("each mail counts what happened within the hours after it", () => {
  const numbers = numbersOf([
    mail({ clickedAt: "2026-12-10T02:00:00Z", signedUpAt: "2026-12-10T03:00:00Z" }),
    mail({ clickedAt: "2026-12-14T02:00:00Z" }), // 4 days later: not within 72 hours
    mail({ signedUpAt: "2026-12-11T01:00:00Z", repliedAt: "2026-12-10T05:00:00Z" }), // a sign-up counts as a click too
    mail({ lost: true }),
  ], 72);
  assert.deepEqual(numbers, { sent: 4, clicked: 2, signedUp: 2, replied: 1, lost: 1 });
});

test("the difference of two rates, its 95% range and p", () => {
  assert.ok(Math.abs(normalCdf(1.96) - 0.975) < 1e-4);
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-9);
  const same = rateDifference({ x: 40, n: 500 }, { x: 40, n: 500 })!;
  assert.equal(same.diff, 0);
  assert.ok(same.p > 0.99);
  const better = rateDifference({ x: 40, n: 500 }, { x: 80, n: 500 })!;
  assert.ok(better.low > 0 && better.p < 0.01);
  assert.equal(rateDifference({ x: 0, n: 0 }, { x: 1, n: 10 }), null);
  assert.match(differenceLine("가입률", { a: "A", b: "B" }, { x: 40, n: 500 }, { x: 80, n: 500 }), /^가입률: B가 8\.0%p 높아요 \(95% 범위 \+4\.\d%p~\+1\d\.\d%p\)$/);
  assert.match(differenceLine("가입률", { a: "A", b: "B" }, { x: 40, n: 500 }, { x: 44, n: 500 }), /^가입률: 차이 \+0\.8%p는 우연과 구분되지 않아요/);
  assert.match(differenceLine("가입률", { a: "A", b: "B" }, { x: 80, n: 500 }, { x: 40, n: 500 }), /^가입률: A가 8\.0%p 높아요/);
});

test("the copy test's message tags Shaun, shows both arms and says what goes out now", () => {
  const message = armTestMessage({
    test: FIRST_MAIL_COPY_TEST, mention: "<@U0>", hours: 72,
    numbers: { a: { sent: 500, clicked: 120, signedUp: 40, replied: 30, lost: 3 }, b: { sent: 480, clicked: 130, signedUp: 52, replied: 28, lost: 2 } },
  });
  const all = JSON.stringify(message.blocks);
  // The copy test ended early (12/14): it covers 12/10-12/12.
  assert.match(all, /<@U0> 12\/10~12\/12에 보낸 메일을 반씩 나눠 비교했어요/);
  assert.match(all, /A · 지금 문구/);
  assert.match(all, /52 \(10\.8%\)/);
  assert.match(all, /지금은 A · 지금 문구으로 보내고 있어요/);
  assert.match(message.text, /^\[gtm agent · 첫 메일 문구 A\/B 결과\] 가입률:/);
  assert.equal(spanLabel(FIRST_MAIL_COPY_TEST), "12/10~12/12");
});

test("send time: regions from the kept zone, else from the place; the message compares the 4 weeks before", () => {
  assert.equal(regionOf(mail({ tz: "America/Los_Angeles" })), "north_america");
  assert.equal(regionOf(mail({ tz: "Asia/Seoul" })), "korea");
  assert.equal(regionOf(mail({ tz: "unknown" })), "unknown");
  assert.equal(regionOf(mail({ location: "Bengaluru, India", language: "en" })), "india");
  assert.equal(regionOf(mail({ location: null, language: "en" })), "unknown");
  assert.equal(regionOf(mail({ location: null, language: "ko" })), "korea");
  assert.equal(regionOf(mail({ location: "Berlin, Germany", language: "en" })), "europe_africa");
  const message = sendTimeMessage({
    test: SEND_TIME_TEST, mention: "<@U0>", hours: 72,
    before: { north_america: { sent: 200, clicked: 30, signedUp: 6, replied: 4, lost: 1 } },
    during: { north_america: { primary: { sent: 160, clicked: 40, signedUp: 12, replied: 5, lost: 0 }, comparison: { sent: 40, clicked: 9, signedUp: 3, replied: 1, lost: 0 } } },
  });
  const all = JSON.stringify(message.blocks);
  assert.match(all, /이전 4주/);
  assert.match(all, /북미 가입률/);
  assert.match(all, /12\/200 6\.0%|6\/200 3\.0%/);
});
