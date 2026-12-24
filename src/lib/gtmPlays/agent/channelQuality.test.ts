import assert from "node:assert/strict";
import test from "node:test";
import { channelQualityLine, channelQualityReason, tallyChannelQuality, type ChannelQuality, type QualityMail } from "./channelQuality";

const stats = (over: Partial<ChannelQuality>): ChannelQuality => ({
  sent: 120, signupBase: 60, signedUp: 6, replyBase: 120, replied: 6, unsubscribed: 0, ...over,
});

test("judged from 100 first mails: both rates under 3% turn the channel off, one of them is enough to keep it", () => {
  assert.equal(channelQualityReason(stats({ sent: 99, signedUp: 0, replied: 0, unsubscribed: 9 }), "db"), null, "표본 부족");
  assert.equal(channelQualityReason(stats({}), "db"), null);
  assert.equal(channelQualityReason(stats({ signedUp: 1 }), "db"), null, "replies at 5% keep it on");
  assert.equal(channelQualityReason(stats({ replied: 2 }), "db"), null, "sign-ups at 10% keep it on");
  assert.equal(
    channelQualityReason(stats({ signedUp: 1, replied: 2 }), "db"),
    "구매 DB: 최근 14일 첫 메일의 7일 가입률 1.7%(1/60명), 48시간 답장률 1.7%(2/120명)로 둘 다 3% 미만이라 이 채널을 껐어요. 받는 사람·문구를 확인한 뒤 /ops에서 다시 켜 주세요",
  );
  assert.equal(channelQualityReason(stats({ signupBase: 49, signedUp: 0, replied: 0 }), "db"), null, "the sign-up rate needs 50 mails 7 days old");
});

test("unsubscribes over 2% beyond chance turn it off whatever the rest", () => {
  assert.equal(channelQualityReason(stats({ sent: 150, unsubscribed: 3 }), "applicant"), null, "2.0% is not over 2%");
  // The two stops of 12/17 and 12/21: over 2%, but 3 people say little (Shaun 12/24).
  assert.equal(channelQualityReason(stats({ sent: 120, unsubscribed: 3 }), "applicant"), null, "3 of 120 may be chance");
  assert.equal(channelQualityReason(stats({ sent: 111, unsubscribed: 3 }), "job"), null, "3 of 111 may be chance");
  assert.equal(channelQualityReason(stats({ sent: 1_000, unsubscribed: 27 }), "job"), null);
  assert.equal(
    channelQualityReason(stats({ sent: 100, unsubscribed: 5 }), "applicant"),
    "지원자 파일: 최근 14일 첫 메일 100통 중 수신 거부가 5명(5%)으로 기준 2%를 확실히 넘어 이 채널을 껐어요. 받는 사람·문구를 확인한 뒤 /ops에서 다시 켜 주세요",
  );
  assert.match(channelQualityReason(stats({ sent: 1_000, unsubscribed: 28 }), "job") ?? "", /1000통 중 수신 거부가 28명\(2.8%\)/);
});

test("the tally: 14 days from Ops' last turn-on, sign-ups within 7 days of mails 7 days old, replies within 48 hours", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const mail = (over: Partial<QualityMail>): QualityMail => ({ channel: "db", sentAt: ago(24 * 10), signedUpAt: null, repliedAt: null, unsubscribed: false, ...over });
  const tally = tallyChannelQuality([
    mail({ signedUpAt: ago(24 * 9), repliedAt: ago(24 * 10 - 47) }),
    mail({ signedUpAt: ago(24 * 2) }), // signed up 8 days after: not within 7
    mail({ sentAt: ago(24 * 3), signedUpAt: ago(24 * 2), unsubscribed: true }), // too young for the sign-up rate
    mail({ sentAt: ago(24), repliedAt: ago(20) }), // too young for the reply rate
    mail({ sentAt: ago(24 * 15) }), // outside the 14 days
    mail({ channel: "job", sentAt: ago(24 * 10) }), // before Ops turned job on again
    mail({ channel: "job", sentAt: ago(24 * 5), repliedAt: ago(24 * 5 - 1) }),
  ], now, { job: ago(24 * 6) });
  assert.deepEqual(tally.db, { sent: 4, signupBase: 2, signedUp: 1, replyBase: 3, replied: 1, unsubscribed: 1 });
  assert.deepEqual(tally.job, { sent: 1, signupBase: 0, signedUp: 0, replyBase: 1, replied: 1, unsubscribed: 0 });
});

test("the /ops line: numbers, or 표본 부족", () => {
  assert.equal(channelQualityLine(undefined), "품질 점검: 표본 부족 (최근 14일 첫 메일 0/100통)");
  assert.equal(channelQualityLine(stats({ sent: 157, signupBase: 87, signedUp: 6, replyBase: 157, replied: 4, unsubscribed: 3 })),
    "품질 점검 (최근 14일 첫 메일 157통): 7일 가입 6.9% · 48시간 답장 2.5% · 수신 거부 1.9%");
  assert.equal(channelQualityLine(stats({ sent: 111, signupBase: 60, unsubscribed: 3 })),
    "품질 점검 (최근 14일 첫 메일 111통): 7일 가입 10% · 48시간 답장 5% · 수신 거부 2.7% (기준 2%를 넘었지만 아직 우연일 수 있어 지켜봐요)");
  assert.equal(channelQualityLine(stats({ signupBase: 10 })),
    "품질 점검 (최근 14일 첫 메일 120통): 7일 가입 표본 부족 (10/50통) · 48시간 답장 5% · 수신 거부 0%");
});
