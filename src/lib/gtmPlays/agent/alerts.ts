/**
 * #5 alerts (11/18 risk review: problems showed only as a red line on /ops #5, so nobody saw them unless they looked).
 * What is sent where something goes wrong, and how often the same kind is sent again. Pure; alerts.server.ts sends.
 * Nothing about a person (no name, no address) goes into an alert.
 */

import { dayTitle, type SlackBlock } from "./dailyReport";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export type AgentAlertKind =
  | "brake" | "channel_brake" | "sender_brake" | "complaint" | "send_paused" | "sender_paused" | "tick_error" | "tick_killed"
  | "reply_reading" | "cost_cap_early" | "search_gave_up" | "vendor_refused" | "cold_plan" | "domain_stop" | "seed_check"
  | "source_blocked" | "cold_stuck" | "daily_report" | "seed_slowdown";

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
  // The morning's cron, once a day.
  daily_report: 12 * HOUR_MS,
  // Per mailbox (the key carries it): 조기 감속's half, once when it starts (agent/coldPlan.ts seedSlowdownStep).
  seed_slowdown: 10 * MINUTE_MS,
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
  daily_report: "오늘 Talent GTM 리포트를 다 올리지 못했어요",
  seed_slowdown: "시드 점검이 2번 연속 실패해서 메일함 하나의 하루 콜드 한도를 절반으로 줄였어요",
};

/** Cost cap reached before this Korea-time hour: worth a look (a big upload, or a step costing more than it should). */
export const COST_CAP_EARLY_BEFORE_HOUR = 15;

/** The alerts that @mention the person Ops set to hand replies to (Shaun 11/23: a channel or the agent turned off). */
export const MENTION_KINDS: ReadonlySet<AgentAlertKind> = new Set(["brake", "channel_brake", "sender_brake", "domain_stop", "source_blocked", "cold_stuck", "seed_slowdown"]);

export type NoticeGroup = "check" | "error" | "report";

const GROUP_LABEL: Record<NoticeGroup, string> = { check: "확인 필요", error: "오류", report: "보고" };

/** A failed run is an error; a step of the schedule is news; everything else stopped something a person may have to fix. */
export function alertGroup(kind: AgentAlertKind): NoticeGroup {
  if (kind === "tick_error" || kind === "tick_killed" || kind === "search_gave_up" || kind === "daily_report") return "error";
  return kind === "cold_plan" ? "report" : "check";
}

/** One line of the day's alert message. `detail` is kept short: what does not fit is on /ops. */
export type AgentNotice = { at: string; group: NoticeGroup; title: string; detail: string };

export function alertNotice(kind: AgentAlertKind, detail: string, at: Date): AgentNotice {
  return { at: at.toISOString(), group: alertGroup(kind), title: TITLES[kind], detail: detail.replace(/\s+/g, " ").trim().slice(0, 400) };
}

/** Whom an alert tags, as Slack writes it; "" when the kind tags no one. */
export function alertMention(kind: AgentAlertKind, userId: string | null | undefined): string {
  return userId && MENTION_KINDS.has(kind) && /^[UW][A-Z0-9]{2,}$/.test(userId) ? `<@${userId}> ` : "";
}

/**
 * The day's alerts in one message (Shaun 12/15: "하나의 메세지 (두개 이상이면 쓰레드 답글로)"): the first alert of a Korea-time
 * day is the message, every later one is a comment under it, and the message becomes the list of them.
 * gtm_agent_settings.alert_digest; `ts` is null until the message is up.
 */
export type AlertDigest = { day: string; ts: string | null; notices: AgentNotice[] };

const LINE_DETAIL_CHARS = 80;
const GROUP_LINES_MAX = 10;

/** One alert in full: the day's first message, and every comment. */
export function noticeText(notice: AgentNotice, mention = ""): string {
  return `${mention}*[${GROUP_LABEL[notice.group]}]* ${notice.title}${notice.detail ? `\n${notice.detail}` : ""}`;
}

/** The day's message: its only alert in full, or the list of them by group, the same alert told once with its times. */
export function digestMessage(digest: AlertDigest, opsUrl: string, mention = ""): { text: string; blocks: SlackBlock[] } {
  const { notices } = digest;
  const title = `[Ashley 알림] ${dayTitle(digest.day)} · ${notices.length}건`;
  const section = (text: string): SlackBlock => ({ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2_900) } });
  const foot = (text: string): SlackBlock => ({ type: "context", elements: [{ type: "mrkdwn", text }] });
  const link = `<${opsUrl}|/ops에서 보기>`;
  if (notices.length === 1) {
    return { text: `${title} · ${notices[0].title}`, blocks: [section(`*${title}*\n${noticeText(notices[0], mention)}`), foot(link)] };
  }
  const time = (at: string) => new Date(Date.parse(at) + 9 * 3_600_000).toISOString().slice(11, 16);
  const groups = (Object.keys(GROUP_LABEL) as NoticeGroup[]).flatMap((group) => {
    const own = notices.filter((notice) => notice.group === group);
    if (!own.length) return [];
    const same = new Map<string, AgentNotice[]>();
    for (const notice of own) same.set(notice.title, [...(same.get(notice.title) ?? []), notice]);
    const lines = [...same.values()].reverse().map((each) => {
      if (each.length > 1) return `• ${each[0].title} · ${each.length}번 (${each.map((notice) => time(notice.at)).join(", ")})`;
      const [{ at, title: what, detail }] = each;
      const short = detail.length > LINE_DETAIL_CHARS ? `${detail.slice(0, LINE_DETAIL_CHARS - 1)}…` : detail;
      return `• ${time(at)} ${what}${short ? ` · ${short}` : ""}`;
    });
    const more = lines.length - GROUP_LINES_MAX;
    return [section([`*${GROUP_LABEL[group]} ${own.length}*`, ...lines.slice(0, GROUP_LINES_MAX), ...(more > 0 ? [`• 그 밖에 ${more}가지는 댓글에 있어요`] : [])].join("\n"))];
  });
  return { text: title, blocks: [section(`*${title}*`), ...groups, foot(`자세한 내용은 댓글 · ${link}`)] };
}
