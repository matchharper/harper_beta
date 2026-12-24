/**
 * 채널 품질 점검 (I, Shaun 12/14): a candidate channel whose first mails stop getting answers is turned off, as the
 * bounce brake turns one off (store.server.ts brakeAgentChannel): only that channel, with why, Slack told, and Ops
 * turns it on again by hand (its numbers then count from that moment, channel_brakes.since). Why: mail nobody wants is
 * what gets reported as spam, and a reported domain loses Gmail's inbox for every channel.
 *
 * The rule, over the channel's first mails of the last 14 days (test people, 요청 메일 and the company side aside):
 * - judged only from 100 first mails;
 * - off when the 7-day sign-up rate is under 3% and the 48-hour reply rate is under 3%; the sign-up rate is read only
 *   from mails at least 7 days old (50 of them at least), the reply rate from mails at least 48 hours old;
 * - off when unsubscribes are over 2% of the first mails beyond chance (rateEvidence.ts surelyOver, Shaun 12/24: 3 of
 *   111 stopped the main channel on 12/21; now 5 of 100, 10 of 300, 28 of 1,000).
 * 가입 as the team counts it: an account made from the link of the person's first or follow-up mail (gtm id in the
 * link), after the first mail went. A claim by someone who already had an account is not a sign-up here.
 *
 * Pure: the tick (channelQuality.server.ts), /ops and the tests share it.
 */
import { CHANNEL_LABELS, MAIN_CHANNELS, FILL_CHANNELS, type AgentCandidateChannel } from "./channels";
import { surelyOver } from "./rateEvidence";

export const QUALITY_DAYS = 14;
export const QUALITY_MIN_SENT = 100;
export const QUALITY_SIGNUP_DAYS = 7;
export const QUALITY_REPLY_HOURS = 48;
/** The sign-up rate needs this many mails old enough to have had their 7 days. */
export const QUALITY_MIN_MATURE = 50;
export const QUALITY_LOW_RATE = 0.03;
export const QUALITY_UNSUBSCRIBE_RATE = 0.02;

/** The channels judged: every candidate channel but 요청 메일 (its own brake, agent/channels.ts REQUEST_CHANNELS). */
export const QUALITY_CHANNELS: readonly AgentCandidateChannel[] = [...MAIN_CHANNELS, ...FILL_CHANNELS];

export type ChannelQuality = {
  /** First mails of the last 14 days (from when Ops last turned the channel on). */
  sent: number;
  /** Of them, at least 7 days old, and those whose person signed up within 7 days. */
  signupBase: number;
  signedUp: number;
  /** Of them, at least 48 hours old, and those whose person replied within 48 hours. */
  replyBase: number;
  replied: number;
  /** People who turned the mail off (first mail or follow-up). */
  unsubscribed: number;
};

const percent = (n: number, d: number) => `${Math.round((n / d) * 1000) / 10}%`;

/** Why the channel is turned off, or null. */
export function channelQualityReason(stats: ChannelQuality, channel: AgentCandidateChannel): string | null {
  if (stats.sent < QUALITY_MIN_SENT) return null;
  const where = `${CHANNEL_LABELS[channel]}: `;
  const again = "받는 사람·문구를 확인한 뒤 /ops에서 다시 켜 주세요";
  if (surelyOver(stats.unsubscribed, stats.sent, QUALITY_UNSUBSCRIBE_RATE)) {
    return `${where}최근 ${QUALITY_DAYS}일 첫 메일 ${stats.sent}통 중 수신 거부가 ${stats.unsubscribed}명(${percent(stats.unsubscribed, stats.sent)})으로 `
      + `기준 ${percent(QUALITY_UNSUBSCRIBE_RATE, 1)}를 확실히 넘어 이 채널을 껐어요. ${again}`;
  }
  const signupLow = stats.signupBase >= QUALITY_MIN_MATURE && stats.signedUp / stats.signupBase < QUALITY_LOW_RATE;
  const replyLow = stats.replyBase > 0 && stats.replied / stats.replyBase < QUALITY_LOW_RATE;
  if (signupLow && replyLow) {
    return `${where}최근 ${QUALITY_DAYS}일 첫 메일의 7일 가입률 ${percent(stats.signedUp, stats.signupBase)}(${stats.signedUp}/${stats.signupBase}명), `
      + `48시간 답장률 ${percent(stats.replied, stats.replyBase)}(${stats.replied}/${stats.replyBase}명)로 둘 다 3% 미만이라 이 채널을 껐어요. ${again}`;
  }
  return null;
}

/** The line /ops shows under the channel: its numbers, or 표본 부족 while it is not judged yet. */
export function channelQualityLine(stats: ChannelQuality | undefined): string {
  const s = stats ?? { sent: 0, signupBase: 0, signedUp: 0, replyBase: 0, replied: 0, unsubscribed: 0 };
  if (s.sent < QUALITY_MIN_SENT) return `품질 점검: 표본 부족 (최근 ${QUALITY_DAYS}일 첫 메일 ${s.sent}/${QUALITY_MIN_SENT}통)`;
  const signup = s.signupBase >= QUALITY_MIN_MATURE
    ? `7일 가입 ${percent(s.signedUp, s.signupBase)}` : `7일 가입 표본 부족 (${s.signupBase}/${QUALITY_MIN_MATURE}통)`;
  const reply = s.replyBase ? `48시간 답장 ${percent(s.replied, s.replyBase)}` : "48시간 답장 —";
  // Over the limit but not beyond chance: said here, so a person sees it before the check would stop the channel.
  const watch = s.unsubscribed / s.sent > QUALITY_UNSUBSCRIBE_RATE && !surelyOver(s.unsubscribed, s.sent, QUALITY_UNSUBSCRIBE_RATE)
    ? ` (기준 ${percent(QUALITY_UNSUBSCRIBE_RATE, 1)}를 넘었지만 아직 우연일 수 있어 지켜봐요)` : "";
  return `품질 점검 (최근 ${QUALITY_DAYS}일 첫 메일 ${s.sent}통): ${signup} · ${reply} · 수신 거부 ${percent(s.unsubscribed, s.sent)}${watch}`;
}

/** One first mail as the server reads it: when it went, and what its person did. */
export type QualityMail = {
  channel: AgentCandidateChannel;
  sentAt: string;
  signedUpAt: string | null;
  repliedAt: string | null;
  unsubscribed: boolean;
};

const HOUR_MS = 3_600_000;

/**
 * Each channel's numbers at `now`, counting only mails from when Ops last turned the channel on (`since`, ISO) and
 * within the last 14 days.
 */
export function tallyChannelQuality(
  mails: readonly QualityMail[], now: Date, since: Partial<Record<AgentCandidateChannel, string | null>> = {},
): Partial<Record<AgentCandidateChannel, ChannelQuality>> {
  const out: Partial<Record<AgentCandidateChannel, ChannelQuality>> = {};
  const from = now.getTime() - QUALITY_DAYS * 24 * HOUR_MS;
  const signupMs = QUALITY_SIGNUP_DAYS * 24 * HOUR_MS;
  const replyMs = QUALITY_REPLY_HOURS * HOUR_MS;
  for (const mail of mails) {
    const at = Date.parse(mail.sentAt);
    const on = Date.parse(since[mail.channel] ?? "");
    if (!Number.isFinite(at) || at < from || at > now.getTime() || (Number.isFinite(on) && at < on)) continue;
    const s = out[mail.channel] ?? (out[mail.channel] = { sent: 0, signupBase: 0, signedUp: 0, replyBase: 0, replied: 0, unsubscribed: 0 });
    s.sent += 1;
    if (mail.unsubscribed) s.unsubscribed += 1;
    const within = (value: string | null, ms: number) => {
      const t = Date.parse(value ?? "");
      return Number.isFinite(t) && t >= at && t - at <= ms;
    };
    if (now.getTime() - at >= signupMs) {
      s.signupBase += 1;
      if (within(mail.signedUpAt, signupMs)) s.signedUp += 1;
    }
    if (now.getTime() - at >= replyMs) {
      s.replyBase += 1;
      if (within(mail.repliedAt, replyMs)) s.replied += 1;
    }
  }
  return out;
}
