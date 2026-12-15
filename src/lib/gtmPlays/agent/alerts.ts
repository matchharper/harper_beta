/**
 * #5 alerts (11/18 risk review: problems showed only as a red line on /ops #5, so nobody saw them unless they looked).
 * What is sent where something goes wrong, and how often the same kind is sent again. Pure; alerts.server.ts sends.
 * Nothing about a person (no name, no address) goes into an alert.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export type AgentAlertKind =
  | "brake" | "channel_brake" | "sender_brake" | "complaint" | "send_paused" | "sender_paused" | "tick_error" | "tick_killed"
  | "reply_reading" | "cost_cap_early" | "search_gave_up" | "vendor_refused" | "cold_plan" | "domain_stop" | "seed_check"
  | "source_blocked" | "cold_stuck";

/** The same kind is sent at most once in this long (a problem that lasts is not repeated every 5-minute tick). */
export const ALERT_EVERY_MS: Record<AgentAlertKind, number> = {
  brake: 6 * HOUR_MS,
  // Once per channel (the key carries it): a channel is turned off once, until Ops turns it on again.
  channel_brake: 10 * MINUTE_MS,
  // Once per mailbox (the key carries it), as a channel's.
  sender_brake: 10 * MINUTE_MS,
  complaint: 10 * MINUTE_MS,
  send_paused: HOUR_MS,
  // Per mailbox: one that keeps refusing (a missing delegation scope) is said once an hour, not every tick.
  sender_paused: HOUR_MS,
  tick_error: HOUR_MS,
  tick_killed: 3 * HOUR_MS,
  reply_reading: 6 * HOUR_MS,
  cost_cap_early: 20 * HOUR_MS,
  search_gave_up: 12 * HOUR_MS,
  // A bad key or no balance lasts until someone fixes it: twice a day is enough to be seen.
  vendor_refused: 12 * HOUR_MS,
  // Per mailbox: the 콜드 한도 일정 moves a few times a day at most (agent/coldPlan.server.ts: its day, its seed checks).
  cold_plan: 10 * MINUTE_MS,
  // Once per domain (the key carries it), as a mailbox's brake (agent/healthGate.ts, Shaun 12/14).
  domain_stop: 10 * MINUTE_MS,
  // MailReach without a key or credits (agent/seedChecks.server.ts): until someone fixes it, twice a day.
  seed_check: 12 * HOUR_MS,
  // Per source (the key carries it): a blocked address source lasts until its 30 days move on; once a day is enough.
  source_blocked: 24 * HOUR_MS,
  // Per mailbox (the key carries it): 14 days without starting or coming back (2 passing seed checks in a row; 12/15) (agent/coldPlan.ts coldStuck); once a week.
  cold_stuck: 7 * 24 * HOUR_MS,
};

const TITLES: Record<AgentAlertKind, string> = {
  brake: "에이전트가 스스로 꺼졌어요",
  channel_brake: "채널 하나를 껐어요 (나머지는 계속 보내요)",
  sender_brake: "보내는 메일함 하나를 껐어요",
  complaint: "스팸 신고가 들어왔어요",
  send_paused: "메일 보내기가 멈췄어요",
  sender_paused: "메일함 하나에서 보내지 못했어요 (다른 메일함으로 계속 보내요)",
  tick_error: "실행 중 오류가 났어요",
  tick_killed: "실행이 끝까지 가지 못하고 멈췄어요",
  reply_reading: "답장을 읽지 못하고 있어요 (후속 메일은 기다려요)",
  cost_cap_early: "오후 3시 전에 하루 비용 한도에 닿았어요",
  search_gave_up: "사람 찾기를 끝내지 못해 건너뛰었어요",
  vendor_refused: "treg가 요청을 거절했어요 (키·잔액 확인)",
  cold_plan: "메일함 콜드 한도 일정이 바뀌었어요",
  domain_stop: "도메인 하나의 메일함을 모두 멈췄어요",
  seed_check: "시드 점검을 하지 못하고 있어요 (MailReach 키·점검 횟수 확인)",
  source_blocked: "주소 출처 하나를 막았어요 (그 출처 주소로는 보내지 않아요)",
  cold_stuck: "메일함 하나가 오래 시드 점검을 통과하지 못하고 있어요 (저절로는 다시 시작하지 않아요)",
};

/** Cost cap reached before this Korea-time hour: worth a look (a big upload, or a step costing more than it should). */
export const COST_CAP_EARLY_BEFORE_HOUR = 15;

/** The alerts that @mention the person Ops set to hand replies to (Shaun 11/23: a channel or the agent turned off). */
export const MENTION_KINDS: ReadonlySet<AgentAlertKind> = new Set(["brake", "channel_brake", "sender_brake", "domain_stop", "source_blocked", "cold_stuck"]);

export function alertText(kind: AgentAlertKind, detail: string, opsUrl: string, mentionUserId: string | null = null): string {
  const line = detail.replace(/\s+/g, " ").trim().slice(0, 400);
  const mention = mentionUserId && MENTION_KINDS.has(kind) && /^[UW][A-Z0-9]{2,}$/.test(mentionUserId) ? `<@${mentionUserId}> ` : "";
  return `${mention}[gtm agent] ${TITLES[kind]}${line ? `\n${line}` : ""}\n${opsUrl}`;
}

/** The webhook, when it is a Slack incoming webhook (else alerts.server.ts posts as the Harper Slack app to #gtm-talent). */
export function alertWebhook(env: Record<string, string | undefined>): string | null {
  const url = env.GTM_AGENT_ALERT_WEBHOOK?.trim() ?? "";
  return /^https:\/\/hooks\.slack\.com\/services\/\S+$/.test(url) ? url : null;
}
