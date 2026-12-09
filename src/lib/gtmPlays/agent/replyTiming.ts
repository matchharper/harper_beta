/**
 * #5 when Ashley answers a candidate's mail (Shaun 12/9: "다시 생각해보니, 경우에 따라서는 빠르게 답하는게 좋을거같네"):
 * while their interest is fresh, at any hour and on any day, a few minutes after they wrote; a mail that could not be
 * answered then (Ashley already wrote to them today, the agent was off) waits for their daytime rather than landing in
 * their night. Pure: ashleyAgent.ts processAshleyReplies and the tests share it.
 *
 * - Before 12/9 a reply went only in Korea's sending hours (평일 9~21시): a mail from the Americas in their morning waited
 *   for Korea's next morning, their evening. Mails to companies keep those hours (their working hours are Korea's).
 * - A few minutes, not seconds (REPLY_DELAY_MS, fixed per mail): an answer that comes back at once reads as automatic.
 * - The one-Ashley-mail-per-address-per-Korea-day rule (11/22) is unchanged: a second mail the same Korea day waits for
 *   the next one, and is then late.
 */
import { stableUnit } from "./experiments";
import { zoneOffsetMinutes, type SendZone } from "./sendZones";

/** How long after their mail she answers: between these, the same for one mail every time it is looked at. */
export const REPLY_DELAY_MS = { min: 2 * 60_000, max: 10 * 60_000 } as const;
/** A mail answered within this long after it came is answered at any hour (they are up: they just wrote). */
export const REPLY_FRESH_MS = 60 * 60_000;
/** A later answer goes inside these hours where they are. */
export const REPLY_DAY_HOURS = { start: 8, end: 21 } as const;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** This mail's wait before her answer (2-10 minutes). */
export function replyDelayMs(messageId: string): number {
  return REPLY_DELAY_MS.min + Math.floor(stableUnit(`reply:${messageId}`) * (REPLY_DELAY_MS.max - REPLY_DELAY_MS.min));
}

/**
 * The hour (0-23) where they are: their zone abroad, else Korea time (also with no place: such a person is often in
 * Korea, so a late answer keeps Korea's daytime).
 */
export function localHourOf(zone: SendZone, at: Date): number {
  const offsetMinutes = zone.kind === "abroad" ? zoneOffsetMinutes(zone.zone, at) : 9 * 60;
  const local = at.getTime() + offsetMinutes * 60_000;
  return Math.floor((((local % DAY_MS) + DAY_MS) % DAY_MS) / HOUR_MS);
}

export type ReplyTiming = { due: true } | { due: false; reason: "delay" | "night" };

/**
 * Whether her answer to their newest mail goes now: not before its few minutes; within REPLY_FRESH_MS at any hour;
 * later, only inside REPLY_DAY_HOURS where they are.
 */
export function candidateReplyTiming(args: { messageId: string; occurredAt: string; now: Date; zone: SendZone }): ReplyTiming {
  const occurred = Date.parse(args.occurredAt);
  if (!Number.isFinite(occurred)) return { due: true };
  const age = args.now.getTime() - occurred;
  if (age < replyDelayMs(args.messageId)) return { due: false, reason: "delay" };
  if (age <= REPLY_FRESH_MS) return { due: true };
  const hour = localHourOf(args.zone, args.now);
  return hour >= REPLY_DAY_HOURS.start && hour < REPLY_DAY_HOURS.end ? { due: true } : { due: false, reason: "night" };
}
