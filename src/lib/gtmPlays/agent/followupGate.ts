/**
 * #5 후속 메일 게이팅 (H, Shaun 12/14 "좋음": Ashley 콜드메일 스팸 대응 설계). 12/11 talentharper.com 메일이 Gmail
 * 스팸함으로 간 뒤, 반응 없는 사람에게 같은 메일함에서 한 번 더 보내는 후속 메일은 스팸 신호만 더한다고 봤다.
 *   - 후속 메일은 첫 메일에 반응한 사람에게만 간다: 첫 메일 페이지를 열었거나(clicked, gtm_mails.first_opened_at)
 *     답장한 사람. 반응이 없으면 후속 메일 때가 와도 보내지 않고 끝낸다(followUps, run.server.ts).
 *   - 첫 메일을 보낸 메일함이 은퇴(senders.ts retired)했으면 보내지 않고 끝낸다. 꺼졌거나 자동 정지로 쉬는 중이면
 *     지금처럼 기다린다(senders.ts threadSender).
 *   - 후속 메일은 메일함 하루 최대의 30%까지만 쓴다(FOLLOWUP_SHARE): 남은 몫은 첫 메일 것이다.
 * Pure: the run, /ops and the tests share it.
 */

import { CANDIDATE_CHANNELS, CUSTOMER_LANE, type AgentQueueKey, type ChannelSettings } from "./channels";

/** The part of a mailbox's daily max follow-ups may take (the rest is the first mails'). */
export const FOLLOWUP_SHARE = 0.3;

export const FOLLOWUP_NO_REACTION_NOTE = "첫 메일에 반응(페이지 열기·답장)이 없어 후속 메일을 보내지 않았어요";

export function followupRetiredNote(email: string): string {
  return `첫 메일을 보낸 메일함(${email || "주소 없음"})이 은퇴해 후속 메일을 보내지 않았어요`;
}

/**
 * Whether the person reacted to the first mail: opened its page (the timeline's 'clicked' line, or the mail's
 * first_opened_at before that line is written) or replied.
 */
export function followupReacted(facts: { clicked: boolean; openedAt: string | Date | null | undefined; repliedAt?: string | Date | null }): boolean {
  return facts.clicked || Boolean(facts.openedAt) || Boolean(facts.repliedAt);
}

/** Follow-ups a mailbox may send in a day: FOLLOWUP_SHARE of its daily max, rounded down (no max of its own: no limit). */
export function followupShareCap(dailyCap: number | null): number {
  if (dailyCap === null) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor(Math.max(0, dailyCap) * FOLLOWUP_SHARE));
}

/** Follow-ups this mailbox may still send today. */
export function followupShareLeft(dailyCap: number | null, followupsToday: number): number {
  const cap = followupShareCap(dailyCap);
  return cap === Number.POSITIVE_INFINITY ? cap : Math.max(0, cap - Math.max(0, followupsToday));
}

/** What a due follow-up's mailbox is: sending, resting (off or braked: the follow-up waits) or retired (it ends). */
export type FollowupMailboxState = "sending" | "resting" | "retired";

/** One follow-up not sent yet (/ops 후속 메일 대기). */
export type FollowupQueueRow = { reacted: boolean; mailbox: FollowupMailboxState };

/**
 * /ops 후속 메일 대기: the first follow-ups not sent yet (due or ahead), split by what H does with them.
 *   toSend      reacted, and its mailbox sends (or rests: then it waits, counted in `resting` too)
 *   noReaction  no reaction: never sent, the person ends when it is due
 *   retired     reacted, but its mailbox retired: never sent
 */
export type FollowupQueue = { pending: number; toSend: number; resting: number; noReaction: number; retired: number };

export function summarizeFollowupQueue(rows: readonly FollowupQueueRow[]): FollowupQueue {
  const queue: FollowupQueue = { pending: rows.length, toSend: 0, resting: 0, noReaction: 0, retired: 0 };
  for (const row of rows) {
    if (!row.reacted) queue.noReaction += 1;
    else if (row.mailbox === "retired") queue.retired += 1;
    else {
      queue.toSend += 1;
      if (row.mailbox === "resting") queue.resting += 1;
    }
  }
  return queue;
}

/** /ops line: "예정 737 · 반응 없어 안 보냄 652 · 메일함 쉬는 중 3". */
export function followupQueueNote(queue: FollowupQueue): string {
  return [
    `예정 ${queue.pending}`,
    `반응 없어 안 보냄 ${queue.noReaction}`,
    queue.resting ? `메일함 쉬는 중 ${queue.resting}` : "",
    queue.retired ? `은퇴한 메일함 ${queue.retired}` : "",
  ].filter(Boolean).join(" · ");
}

/**
 * 보낼 대기열 (Shaun 12/21): what the work tick's queue (agent/tickRules.ts workPaused, store.server.ts
 * countAgentSendQueue) counts as sure to go. It counts only what the send step would really send, by the same rules:
 *   - a written first mail or a due follow-up of a lane that is on (a channel switched on; the customer Roles' lane
 *     while the DB channel is on, run.server.ts pullCustomerRoles). An off lane's follow-ups are not even read by the
 *     follow-up step (run.server.ts followUps), so they wait there for as long as it stays off. A lane at its daily max
 *     today still counts: it sends again tomorrow, within the queue's days;
 *   - a follow-up the follow-up step would not end: the person reacted to the first mail (followupReacted; a job-page
 *     request only by a click or a reply, request.ts REQUEST_FOLLOWUP_RULE), none was sent yet, it is at most
 *     FOLLOWUP_MAX_LATE_DAYS late, and its first mail's mailbox did not retire.
 * Why: 12/14 sent follow-ups to reacting people only and switched most channels off, and the warmup made the queue's
 * cap small (140 a day), while the queue still counted every follow-up: 12/21 it counted 441 when 54 could go, and no
 * new person was worked on or written from 12/15 (first mails 0 from 12/18).
 */
export type FollowupQueueScope = { lanes: AgentQueueKey[]; retiredMailboxes: string[] };

export function followupQueueScope(settings: {
  channels: ChannelSettings; senders?: ReadonlyArray<{ email: string; retired?: boolean | null }> | null;
}): FollowupQueueScope {
  const lanes: AgentQueueKey[] = CANDIDATE_CHANNELS.filter((channel) => settings.channels[channel]?.enabled);
  if (settings.channels.db?.enabled) lanes.push(CUSTOMER_LANE);
  const retiredMailboxes = (settings.senders ?? [])
    .filter((sender) => sender.retired)
    .map((sender) => sender.email.trim().toLowerCase());
  return { lanes, retiredMailboxes };
}
