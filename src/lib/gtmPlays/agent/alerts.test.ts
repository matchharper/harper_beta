import assert from "node:assert/strict";
import test from "node:test";
import { ALERT_EVERY_MS, alertNotice, digestMessage, noticeText, type AgentAlertKind, type AgentNotice } from "./alerts";

const OPS = "https://matchharper.com/ops/gtm-plays";
const at = (time: string) => new Date(`2026-12-15T${time}:00+09:00`);

test("a lasting problem is not sent on every 5-minute tick", () => {
  for (const every of Object.values(ALERT_EVERY_MS)) assert.ok(every >= 10 * 60_000);
});

test("the day's only alert is the message, in full", () => {
  const { text, blocks } = digestMessage({ day: "2026-12-11", ts: null, notices: [alertNotice("tick_error", "400 Invalid\n  prompt", at("07:02"))] }, OPS);
  assert.equal(text, "[Ashley 알림] 12/11 (금) · 1건 · 실행 중 오류가 났어요");
  assert.deepEqual(blocks[0], {
    type: "section", text: { type: "mrkdwn", text: "*[Ashley 알림] 12/11 (금) · 1건*\n*[오류]* 실행 중 오류가 났어요\n400 Invalid prompt" },
  });
});

test("from the second on, the message lists them by group, the newest first, a repeated one once with its times", () => {
  const report: AgentNotice = { at: at("10:42").toISOString(), group: "report", title: "첫 메일 문구 A/B 결과", detail: "" };
  const { text, blocks } = digestMessage({
    day: "2026-12-15", ts: "1.2",
    notices: [
      alertNotice("tick_killed", "시간 초과 등", at("09:22")), report, alertNotice("tick_killed", "시간 초과 등", at("12:40")),
      alertNotice("domain_stop", "talentharper.com", at("14:51")), alertNotice("sender_brake", "x".repeat(200), at("14:56")),
    ],
  }, OPS);
  assert.equal(text, "[Ashley 알림] 12/15 (화) · 5건");
  const sections = blocks.slice(1, -1).map((block) => (block.text as { text: string }).text.split("\n"));
  assert.deepEqual(sections.map((lines) => lines[0]), ["*확인 필요 2*", "*오류 2*", "*보고 1*"]);
  assert.equal(sections[0][1], `• 14:56 보내는 메일함 하나를 껐어요 · ${"x".repeat(79)}…`);
  assert.equal(sections[0][2], "• 14:51 도메인 하나의 메일함을 모두 멈췄어요 · talentharper.com");
  assert.deepEqual(sections[1].slice(1), ["• 실행이 끝까지 가지 못하고 멈췄어요 · 2번 (09:22, 12:40)"]);
  assert.deepEqual(sections[2].slice(1), ["• 10:42 첫 메일 문구 A/B 결과"]);
});

test("no alert tags anyone, a stop included (Shaun 12/24: only a reply a person has to answer notifies)", () => {
  for (const kind of Object.keys(ALERT_EVERY_MS) as AgentAlertKind[]) {
    const notice = alertNotice(kind, "이유", at("09:00"));
    assert.doesNotMatch(noticeText(notice), /<[@!]/);
    assert.doesNotMatch(JSON.stringify(digestMessage({ day: "2026-12-24", ts: null, notices: [notice] }, OPS)), /<[@!]/);
  }
});
