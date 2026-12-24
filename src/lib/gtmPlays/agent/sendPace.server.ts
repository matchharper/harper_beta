import "server-only";

import { CUSTOMER_LANE, byQueueOrder, channelOf, channelRoomLeft, type AgentQueueKey } from "./channels";
import { customerRoleSendRoom } from "./customerRoles";
import { SEND_TIME_TEST, armAt } from "./experiments";
import { countAgentMailsToday } from "./send.server";
import { capsPerMailbox } from "./senders";
import { tickSenderPlan } from "./senders.server";
import {
  firstMailWindow, followupWindow, sendZoneOf, windowNextOpen, windowOpenAt, windowTicksLeftToday, zoneLabel,
  type AbroadArm, type SendWindowSpec, type SendZone,
} from "./sendZones";
import {
  hoursFromSignal, planWindowSends, sendWindowOpen, signalDelayLabel, windowPace, type SendWindow, type WindowedWaiting,
} from "./sendTiming";
import { channelUseToday, listAgentSendQueue, readAgentPerson } from "./store.server";
import type { AgentPerson, AgentSettings } from "./types";

/**
 * #5 send timing for a dispatcher tick (rules in agent/sendTiming.ts and agent/sendZones.ts): how many mails today's cap
 * still allows, each person's own window (Shaun 12/9: where they are), and which approved people go now.
 */

/** At most this many in one tick by the 24-hour rule (the pace still counts them). */
const DUE_MAX = 20;
/** At most this many paced first mails in one tick, however short the windows are. */
const PACED_MAX = 30;
/**
 * How many waiting people one tick looks at (ids, places and signal times only): enough that the people whose window is
 * still ahead today are found when the cap nears 1000 a day (12/9 review: windows are read after the query's limit).
 */
const QUEUE_LOOKAHEAD = 4_000;

export const sendWindowOf = (settings: AgentSettings): SendWindow => ({
  startHour: settings.sendStartHour, endHour: settings.sendEndHour, weekdays: settings.sendWeekdays,
});

/**
 * A chosen Korea-time weekday, within the hours: Korea's window, which company mails and Ashley's mails to companies
 * keep (a candidate's first mail and follow-up go in their own window: personSendWindow).
 */
export const sendWindowNow = (settings: AgentSettings, now: Date) => sendWindowOpen(now, sendWindowOf(settings));

/** This tick's mails: `quota` left of today's cap (the pace is each window's: mailsToSendNow, followupGoesNow). */
export type TickMailBudget = { quota: number };

// One budget per tick: first mails and follow-ups get the same `now` from runAgentSendTick, so they share it.
const budgets = new WeakMap<Date, TickMailBudget>();

export async function tickMailBudget(settings: AgentSettings, now: Date): Promise<TickMailBudget> {
  const known = budgets.get(now);
  if (known) return known;
  // What the mailboxes that can send now may still send today (agent/senders.ts); without a list, also within the older
  // 하루 메일 수 (the one sender has no max of its own).
  const senderRoom = (await tickSenderPlan(settings, now)).roomTotal();
  const quota = capsPerMailbox(settings) && Number.isFinite(senderRoom)
    ? Math.max(0, senderRoom)
    : Math.max(0, Math.min(settings.dailyMailCap - await countAgentMailsToday(now), senderRoom));
  const budget = { quota };
  budgets.set(now, budget);
  return budget;
}

/** One mail went out this tick. */
export function spendTickMail(budget: TickMailBudget) {
  budget.quota = Math.max(0, budget.quota - 1);
}

/** Where a person is, their SEND_TIME_TEST arm (abroad only) and whether the arm is kept on the mail (the test runs). */
export function personSendZone(person: { id: string; location?: string | null; language?: "ko" | "en" | null }, now: Date): {
  zone: SendZone; arm: AbroadArm; assigned: boolean;
} {
  const zone = sendZoneOf(person);
  if (zone.kind !== "abroad") return { zone, arm: "primary", assigned: false };
  const { arm, assigned } = armAt(SEND_TIME_TEST, person.id, now);
  return { zone, arm: arm === "comparison" ? "comparison" : "primary", assigned };
}

/**
 * The window a person's mail goes in now: their first mail's (agent/sendZones.ts firstMailWindow), or for a follow-up
 * the hours they opened the first mail's page (`openedAt`; followupWindow).
 */
export function personSendWindow(
  person: { id: string; location?: string | null; language?: "ko" | "en" | null }, settings: AgentSettings, now: Date,
  followup?: { openedAt: string | null },
): SendWindowSpec {
  const { zone, arm } = personSendZone(person, now);
  const korea = { startHour: settings.sendStartHour, endHour: settings.sendEndHour, weekdays: settings.sendWeekdays };
  return followup ? followupWindow(zone, arm, korea, now, followup.openedAt) : firstMailWindow(zone, arm, korea, now);
}

/** What the first mail's "sent" line keeps about its timing: the zone, and the arm while SEND_TIME_TEST runs. */
export function sentZoneFacts(person: { id: string; location?: string | null; language?: "ko" | "en" | null }, now: Date): {
  tz: string; ab: Record<string, string>;
} {
  const { zone, arm, assigned } = personSendZone(person, now);
  return { tz: zoneLabel(zone), ab: assigned ? { [SEND_TIME_TEST.key]: arm } : {} };
}

type WindowTiming = { ticksLeft: number; nextOpen: Date | null; openNow: boolean };
const timers = new WeakMap<Date, Map<string, WindowTiming>>();

/** A window's ticks left today and next chance, once per window a tick (many people share one). */
function windowTimer(now: Date) {
  let known = timers.get(now);
  if (!known) timers.set(now, (known = new Map()));
  const cache = known;
  return (window: SendWindowSpec): WindowTiming => {
    const hit = cache.get(window.key);
    if (hit) return hit;
    const timing = { ticksLeft: windowTicksLeftToday(window, now), nextOpen: windowNextOpen(window, now), openNow: windowOpenAt(window, now) };
    cache.set(window.key, timing);
    return timing;
  };
}

/**
 * A follow-up's window: the hours they opened the first mail's page (sendZones.ts followupWindow) while it has been due
 * less than FOLLOWUP_OPENED_HOURS_MS, then their first mail's window, so a follow-up that missed those hours goes the
 * next day like a first mail (never held back for days by a two-hour window).
 */
export const FOLLOWUP_OPENED_HOURS_MS = 24 * 3_600_000;

export function followupSendWindow(
  row: { id: string; location?: string | null; language?: "ko" | "en" | null; openedAt: string | null; dueAt: string | null },
  settings: AgentSettings, now: Date,
): SendWindowSpec {
  const due = Date.parse(String(row.dueAt ?? ""));
  const fresh = Number.isFinite(due) && now.getTime() - due < FOLLOWUP_OPENED_HOURS_MS;
  return personSendWindow(row, settings, now, { openedAt: fresh ? row.openedAt : null });
}

/** The follow-ups planned today but not sent this tick, by mailbox: the first mails leave today's room for them. */
const followupReserves = new WeakMap<Date, ReadonlyMap<string, number>>();

/**
 * The due follow-ups to try in this tick, in their order (followUps: newest signal first). They come before the first
 * mails (Shaun 11/23) and share today's cap with them: the ones whose window is still ahead today are planned (at most
 * the cap), each spread over its window (sendTiming.ts windowPace), and the first mails leave room for the ones not sent
 * now (mailsToSendNow).
 */
export async function planFollowups<T extends { id: string }>(
  settings: AgentSettings, now: Date, rows: readonly T[], windowOf: (row: T) => SendWindowSpec,
  mailboxOf: (row: T) => { email: string; room: number } | null = () => ({ email: "", room: Number.POSITIVE_INFINITY }),
): Promise<T[]> {
  const budget = await tickMailBudget(settings, now);
  const timer = windowTimer(now);
  // Only a follow-up whose window is still ahead today takes its mailbox's room (`mailboxOf`: null when that mailbox
  // cannot send it today), so one whose window is over never holds back one that can still go (12/9 review).
  const room = new Map<string, number>();
  const planned = rows.flatMap((row) => {
    const timing = timer(windowOf(row));
    if (timing.ticksLeft <= 0) return [];
    const mailbox = mailboxOf(row);
    if (!mailbox) return [];
    const left = room.get(mailbox.email) ?? mailbox.room;
    if (left <= 0) return [];
    room.set(mailbox.email, left - 1);
    return [{ person: row, mailbox: mailbox.email, ...timing }];
  }).slice(0, budget.quota);
  const pace = windowPace({ quota: planned.length, planned });
  const tryNow = planned.filter((item) => item.openNow).slice(0, pace);
  const reserved = new Map<string, number>();
  for (const item of planned) if (!tryNow.includes(item)) reserved.set(item.mailbox, (reserved.get(item.mailbox) ?? 0) + 1);
  followupReserves.set(now, reserved);
  return tryNow.map((item) => item.person);
}

/**
 * Each channel's mails today (first mails and follow-ups), counted once per tick and kept up as the tick sends: how
 * many more a channel may send today (none while it is off; no limit but the shared cap for the existing channels).
 * The customer Roles' lane (agent/customerRoles.ts): its first mails today against its daily max, none while it or the
 * purchased DB channel it finds people in is off.
 */
export type ChannelRoom = { left: (channel: AgentQueueKey) => number; spend: (channel: AgentQueueKey) => void };

const rooms = new WeakMap<Date, ChannelRoom>();

export async function channelRoomToday(settings: AgentSettings, now: Date): Promise<ChannelRoom> {
  const known = rooms.get(now);
  if (known) return known;
  const used = new Map((await channelUseToday(now)).sent);
  const room: ChannelRoom = {
    left: (channel) => (channel === CUSTOMER_LANE
      ? (settings.channels.db.enabled ? customerRoleSendRoom(settings.signals.customerRoles, used.get(channel) ?? 0) : 0)
      : channelRoomLeft(settings.channels[channel], used.get(channel) ?? 0)),
    spend: (channel) => { used.set(channel, (used.get(channel) ?? 0) + 1); },
  };
  rooms.set(now, room);
  return room;
}

/** The person's channel (agent/channels.ts channelOf). */
export const personChannel = (person: Pick<AgentPerson, "source" | "method" | "intent" | "foundAs">) => channelOf(person);

/**
 * The approved people to send to in this tick, in the queue's order (agent/channels.ts: the customer Roles' people, the
 * existing channels' dated people, the new channels' dated people, the applicant file, the DB; newest signal first in
 * each), each in their own window (agent/sendZones.ts; the 24-hour rule's first, over the pace): none when today's cap
 * is used up. Today's cap goes to the first people in that order whose window is still ahead today, and the pace shares
 * it over their windows (sendTiming.ts windowPace), so a window later in the Korea-time day (the Americas' mornings) keeps
 * its people's share. A channel that is off or at its daily max waits (at most its room is planned). `max`: paced mails
 * in one tick at most.
 */
export async function mailsToSendNow(settings: AgentSettings, now: Date, max: number): Promise<Array<{ person: AgentPerson; due: boolean }>> {
  const budget = await tickMailBudget(settings, now);
  // Today's cap less the follow-ups still planned today (planFollowups): they go first, whenever their window comes.
  // Also what the mailboxes' cold caps leave for first mails: the pace spreads what can really go today.
  const reserved = followupReserves.get(now) ?? new Map<string, number>();
  const firstRoom = (await tickSenderPlan(settings, now)).firstRoomTotal(reserved);
  const quota = Math.max(0, Math.min(budget.quota - [...reserved.values()].reduce((sum, n) => sum + n, 0), firstRoom));
  if (quota <= 0) return [];
  const room = await channelRoomToday(settings, now);
  const queue = (await listAgentSendQueue(QUEUE_LOOKAHEAD)).sort(byQueueOrder);
  const timer = windowTimer(now);
  // At most each channel's room left today is planned (the plan never takes more than these, in this order), counted
  // over the people whose window is still ahead today (12/9 review: one whose window is over must not take the room of
  // a later one who can still go today).
  const planned = new Map<AgentQueueKey, number>();
  const timed: Array<WindowedWaiting<(typeof queue)[number]>> = queue.flatMap((person) => {
    const timing = timer(personSendWindow(person, settings, now));
    if (timing.ticksLeft <= 0) return [];
    const taken = planned.get(person.channel) ?? 0;
    if (taken >= room.left(person.channel)) return [];
    planned.set(person.channel, taken + 1);
    return [{ person, ...timing }];
  });
  const today = timed.slice(0, quota);
  const pace = windowPace({ quota, planned: today });
  // `max` bounds a tick's paced mails, unless the windows need more to send today's planned people (windows shorter
  // than Korea's, a cap raised toward 1000 a day): never fewer mails a day because of the windows. The tick's time
  // (maySendNow) still bounds what goes.
  const plan = planWindowSends(today, timed.filter((item) => item.openNow), {
    now, pace, max: Math.max(max, Math.min(PACED_MAX, pace)), dueMax: Math.min(DUE_MAX, quota),
  });
  const people: Array<{ person: AgentPerson; due: boolean }> = [];
  for (const item of plan) {
    const person = await readAgentPerson(item.person.id);
    if (person?.status === "approved") people.push({ person, due: item.due });
  }
  return people;
}

/** The sent line's timing: how long after the signal, and whether the 24-hour rule sent it ahead of the pace. */
export function sentTimingNote(person: Pick<AgentPerson, "signalAt">, sentAt: string, due: boolean): string {
  const hours = hoursFromSignal(person.signalAt, sentAt);
  if (hours === null) return "";
  return ` · 신호 뒤 ${signalDelayLabel(hours)}${due ? " (24시간 지나기 전에 먼저 보냄)" : ""}`;
}
