/**
 * #5 sending mailboxes (Shaun 12/2): the agent sends from more than one mailbox (ashley@matchharper.com through Resend,
 * ashley@talentharper.com through the Gmail API, more later). Ops keeps the list on /ops 설정 (gtm_agent_settings.senders):
 * each mailbox's address, name, on/off and daily max. Pure: the run, /ops and the tests share it.
 *
 * Rules:
 * - A candidate's first mail (a job-page request's too) goes from a mailbox that can send now (on, not braked, set up
 *   on this server, not held this tick) with room left today: the one that sent the fewest today, then the list's
 *   order (pickSender).
 * - The limit is each mailbox's own (Shaun 12/2: "한도는 계정별로", the separate 하루 메일 수 taken off /ops): with a saved
 *   list every mailbox has its daily max and nothing else caps the day (capsPerMailbox); a mailbox turned off later in
 *   the day takes only its own room with it. What they may send together (agentDayCap) is shown and sizes the queue.
 * - A company thread's first mail goes from the first mailbox that is on (primarySender: the name its copy signs with),
 *   while it can send and has room.
 * - A follow-up and a company thread's next mail go from the mailbox the thread started from (threadSender), only
 *   while that one can send and has room; otherwise they wait. Ashley's replies always go from it (people who wrote to
 *   us get their answer even from a mailbox that is off).
 * - Off means nothing new goes from the mailbox (no first mails, no follow-ups); replies are still read and answered.
 * - Retired (은퇴, 12/14 H: Ashley 콜드메일 스팸 대응) means it is out of cold mail for good: no first mails, and the
 *   follow-ups of the threads it started end without a mail (agent/followupGate.ts); replies are still read and
 *   answered from it. Off is a rest (its follow-ups wait); retired is not. Kept on the list so its threads go on.
 * - A mailbox's daily max counts every agent mail from that address that Korea-time day (candidates and companies,
 *   first mails and follow-ups; tests to matchharper.com aside). A job-page request's mail (the person asked for it)
 *   may go over it when no mailbox has room.
 * - How a mailbox sends is not set by Ops: an address on a Gmail sending domain (GTM_GMAIL_SENDER_DOMAINS, by default
 *   talentharper.com; contentsEngine/gmail.ts) goes through the Gmail API as that mailbox; any other through Resend.
 * - An empty list (before Ops saves one, or before the migration) is the one sender of the older settings
 *   (sender_email / sender_name) with no daily max of its own, under the older 하루 메일 수 (dailyMailCap): the agent
 *   sends exactly as before.
 */

import { cleanColdPlan, coldCapToday, coldEnded, type ColdPlan, type ColdState } from "./coldPlan";

export type AgentSender = {
  /** Lower case. */
  email: string;
  name: string;
  /** Off: nothing new goes from it (its replies are still read and answered). */
  enabled: boolean;
  /**
   * Mails a day from this mailbox at most. Every mailbox of a saved list has one (one stored without, from before that
   * was asked, reads as the older 하루 메일 수: store.server.ts); null only for the older single sender (no list), which
   * the older 하루 메일 수 caps.
   */
  dailyCap: number | null;
  /**
   * 은퇴 (12/14): out of cold mail; nothing new goes from it, whatever `enabled` says, and its threads' follow-ups end
   * (agent/followupGate.ts). Ashley's replies still go from it. Stored only when true.
   */
  retired?: boolean;
  /**
   * 콜드 한도 일정 (12/14, agent/coldPlan.ts): 줄이기 (A) or 워밍업 (C). Candidate first mails and follow-ups from it
   * follow the schedule under the daily max; company and consented mails do not. Stored only when set.
   */
  coldPlan?: ColdPlan;
  /** 자동 복귀 안 함 (12/14): a retired mailbox stays retired whatever its seed checks say. Stored only when true. */
  noAutoReturn?: boolean;
};

export type SenderProvider = "resend" | "gmail";

/** Why and when the brake stopped a mailbox; `since`: when Ops turned it on again (its numbers count from then). */
export type SenderBrake = {
  reason: string | null; at: string | null; since: string | null;
  /**
   * Who may turn it on again: "health" — the health gate (agent/healthGate.ts D) stopped it, and it comes back by itself
   * after 2 passing seed checks in a row (agent/coldPlan.ts autoColdStep, Shaun 12/14; 2 since 12/15). None: Ops (bounces, complaints).
   */
  auto?: "health";
};

export const SENDER_DAILY_CAP_MAX = 2000;
/** Mailboxes on the list at most. */
export const MAX_SENDERS = 20;

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export function cleanSenderEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function isSenderEmail(value: unknown): boolean {
  return EMAIL.test(cleanSenderEmail(value));
}

export function senderDomain(email: string | null | undefined): string {
  return cleanSenderEmail(email).split("@")[1] ?? "";
}

function cleanCap(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return null;
  return Math.min(SENDER_DAILY_CAP_MAX, Math.max(0, number));
}

/**
 * The stored or saved list as the agent reads it: valid addresses only, each once (the first entry wins), at most
 * MAX_SENDERS, names on one line, caps whole numbers within 0..SENDER_DAILY_CAP_MAX (or null). Anything else is left
 * out; `dropped` says how many (a save with any refuses to store it, views.server.ts).
 */
export function normalizeSenders(raw: unknown): { senders: AgentSender[]; dropped: number } {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const senders: AgentSender[] = [];
  let dropped = 0;
  for (const item of list) {
    const entry = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const email = cleanSenderEmail(entry.email);
    if (!EMAIL.test(email) || seen.has(email) || senders.length >= MAX_SENDERS) {
      dropped += 1;
      continue;
    }
    seen.add(email);
    senders.push({
      email,
      name: String(entry.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80),
      enabled: entry.enabled !== false,
      dailyCap: cleanCap(entry.dailyCap),
      ...(entry.retired === true ? { retired: true } : {}),
      ...(cleanColdPlan(entry.coldPlan) ? { coldPlan: cleanColdPlan(entry.coldPlan) } : {}),
      ...(entry.noAutoReturn === true ? { noAutoReturn: true } : {}),
    });
  }
  return { senders, dropped };
}

/**
 * A saved list as the agent reads it (store.server.ts): a mailbox stored without a daily max (from before every one had
 * to have it) gets the older 하루 메일 수 (`fallback`), so no mailbox of a list sends without a limit of its own.
 */
export function sendersWithCaps(senders: readonly AgentSender[], fallback: number): AgentSender[] {
  const cap = cleanCap(fallback) ?? 0;
  return senders.map((sender) => ({ ...sender, dailyCap: sender.dailyCap ?? cap }));
}

/** The mailboxes the agent sends from: the saved list, or (none saved) the older settings' one sender, on, no own max. */
export function effectiveSenders(settings: { senders?: readonly AgentSender[] | null; senderEmail?: string | null; senderName?: string | null }): AgentSender[] {
  if (settings.senders?.length) return settings.senders.map((sender) => ({ ...sender }));
  const email = cleanSenderEmail(settings.senderEmail);
  if (!EMAIL.test(email)) return [];
  return [{ email, name: String(settings.senderName ?? "").replace(/\s+/g, " ").trim(), enabled: true, dailyCap: null }];
}

/**
 * The first mailbox that is on (else the first one): what the older single-sender settings hold (sender_email /
 * sender_name are saved from it, for what still reads them: the mail writer's sender line, Ashley's fallback, /ops).
 */
export function primarySender(senders: readonly AgentSender[]): AgentSender | null {
  return senders.find((sender) => sendsNew(sender)) ?? senders.find((sender) => !sender.retired) ?? senders[0] ?? null;
}

/** On and not retired: something new (a first mail, a follow-up, a company thread's first mail) may go from it. */
export function sendsNew(sender: Pick<AgentSender, "enabled" | "retired">): boolean {
  return sender.enabled && !sender.retired;
}

/** How mail from this address goes out. */
export function senderProvider(email: string | null | undefined, gmailDomains: readonly string[]): SenderProvider {
  const domain = senderDomain(email);
  return domain && gmailDomains.includes(domain) ? "gmail" : "resend";
}

/** Why a mailbox cannot send at all (shown on its /ops row), or null. */
export function senderProblem(sender: Pick<AgentSender, "email" | "name">): string | null {
  if (!isSenderEmail(sender.email)) return "보내는 주소를 확인해 주세요";
  if (!sender.name.trim()) return "보내는 사람 이름이 없어요";
  return null;
}

/** The stored brakes, by address (anything malformed left out). */
export function normalizeSenderBrakes(raw: unknown): Record<string, SenderBrake> {
  const brakes: Record<string, SenderBrake> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return brakes;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const email = cleanSenderEmail(key);
    if (!EMAIL.test(email) || !value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    const text = (field: unknown) => (typeof field === "string" && field ? field : null);
    brakes[email] = { reason: text(item.reason), at: text(item.at), since: text(item.since), ...(item.auto === "health" ? { auto: "health" as const } : {}) };
  }
  return brakes;
}

/** Stopped by the brake and not turned on again since. */
export function senderBraked(brake: SenderBrake | null | undefined): boolean {
  if (!brake?.at) return false;
  const at = Date.parse(brake.at);
  const since = brake.since ? Date.parse(brake.since) : Number.NEGATIVE_INFINITY;
  return Number.isFinite(at) && at > since;
}

/**
 * A planned mailbox's state (agent/coldPlan.ts ColdState); null: no plan, retired, its first mails ended (coldEnded,
 * Shaun 12/18: it never starts), off, or stopped by hand or for bounces.
 */
export function coldState(
  sender: Pick<AgentSender, "enabled" | "retired" | "coldPlan">, brake: SenderBrake | null | undefined,
): ColdState | null {
  if (sender.retired || !sender.coldPlan || coldEnded(sender.coldPlan)) return null;
  if (senderBraked(brake)) return brake?.auto === "health" ? "auto_stopped" : null;
  if (!sender.enabled) return null;
  return sender.coldPlan.start ? "sending" : "waiting";
}

/**
 * First mails the listed mailboxes may send on `day` together, by their schedules (a mailbox without a plan: its
 * daily max): 0 when every one is waiting, stopped, off or at a cold cap of 0 (the work tick then finds and writes
 * nobody, so no written mails pile up and expire). Infinity: a mailbox without any max.
 */
export function firstMailDayRoom(senders: readonly AgentSender[], brakes: Readonly<Record<string, SenderBrake>>, day: string): number {
  let room = 0;
  for (const sender of senders) {
    if (!sendsNew(sender) || senderBraked(brakes[sender.email])) continue;
    if (sender.coldPlan && !sender.coldPlan.start) continue;
    const cap = coldCapToday(sender, day) ?? sender.dailyCap;
    room += cap === null ? Number.POSITIVE_INFINITY : Math.max(0, cap);
  }
  return room;
}

/**
 * The brakes after a save: a mailbox the brake stopped that Ops turns on again counts its numbers from `now` (as a
 * channel does). Mailboxes no longer listed keep their line (a mailbox added again later shows why it stopped).
 */
export function brakesAfterSave(
  brakes: Readonly<Record<string, SenderBrake>>, before: readonly AgentSender[], after: readonly AgentSender[], now: string,
): Record<string, SenderBrake> {
  const next: Record<string, SenderBrake> = { ...brakes };
  for (const sender of after) {
    const was = before.find((item) => item.email === sender.email);
    const brake = next[sender.email];
    if (sender.enabled && was && !was.enabled && senderBraked(brake)) next[sender.email] = { ...brake, since: now };
  }
  return next;
}

/**
 * Whether each mailbox's own daily max is the limit (a saved list): then nothing else caps the day, and a mail waits
 * only when its mailbox (a first mail: every mailbox) has no room left (the send's SenderPlan). Without a list, the
 * older 하루 메일 수 caps the day as before (candidate mails, and company mails apart, each up to it).
 */
export function capsPerMailbox(settings: { senders?: readonly AgentSender[] | null }): boolean {
  return Boolean(settings.senders?.length);
}

/**
 * What the agent may send in a day: with a saved list, the daily maxes of its mailboxes that are on, together (a braked
 * one is off); without one, the older 하루 메일 수. What /ops shows as the day's total and what sizes the queue of
 * written mails; with a list it caps nothing itself (capsPerMailbox).
 */
export function agentDayCap(settings: { senders?: readonly AgentSender[] | null; dailyMailCap: number }): number {
  if (!capsPerMailbox(settings)) return settings.dailyMailCap;
  return (settings.senders ?? []).reduce((total, sender) => total + (sendsNew(sender) ? Math.max(0, sender.dailyCap ?? 0) : 0), 0);
}

/** Mails this mailbox may still send today (Infinity with no daily max of its own). */
export function senderRoomLeft(sender: Pick<AgentSender, "dailyCap">, usedToday: number): number {
  return sender.dailyCap === null ? Number.POSITIVE_INFINITY : Math.max(0, sender.dailyCap - Math.max(0, usedToday));
}

/**
 * What a pick looks at: the mailboxes, each one's mails today (by address), and the ones that cannot send now with
 * why (braked, not set up on this server, held for the rest of the tick after its provider refused or did not answer).
 */
export type SenderPickState = {
  senders: readonly AgentSender[];
  used: ReadonlyMap<string, number>;
  unavailable: ReadonlyMap<string, string>;
  /** Cold mails a mailbox may still send today (agent/coldPlan.ts); none: no cold cap. Only first mails' picks read it. */
  coldRoom?: (email: string) => number;
};

/** Can send something new now (room aside). */
function sendable(state: SenderPickState, sender: AgentSender): boolean {
  return sendsNew(sender) && !state.unavailable.has(sender.email) && !senderProblem(sender);
}

/**
 * The mailbox a new first mail goes from: one that can send now with room left today, the one that sent the fewest
 * today, then the list's order. `overCap` (a job-page request): when none has room, the same pick among the ones that
 * can send, room aside. Null when none.
 */
export function pickSender(state: SenderPickState, options: { overCap?: boolean } = {}): AgentSender | null {
  const pick = (needRoom: boolean) => {
    let best: AgentSender | null = null;
    let bestUsed = Number.POSITIVE_INFINITY;
    for (const sender of state.senders) {
      if (!sendable(state, sender)) continue;
      const used = state.used.get(sender.email) ?? 0;
      if (needRoom && senderRoomLeft(sender, used) <= 0) continue;
      // A candidate's first mail also needs room in the mailbox's cold cap (agent/coldPlan.ts); a job-page request
      // (overCap's second pick) is not cold mail.
      if (needRoom && state.coldRoom && state.coldRoom(sender.email) <= 0) continue;
      if (used < bestUsed) {
        best = sender;
        bestUsed = used;
      }
    }
    return best;
  };
  return pick(true) ?? (options.overCap ? pick(false) : null);
}

/**
 * What a thread's next mail goes from, or why it waits. `retired`: its mailbox retired, so it never goes (a follow-up
 * ends: agent/followupGate.ts).
 */
export type ThreadSender = { sender: AgentSender; wait: null } | { sender: null; wait: string; retired?: boolean };

/**
 * The mailbox a thread's next mail goes from: the one its first mail went from, while it can send now and has room
 * today. A mailbox no longer on the list counts as off (its threads' mails wait).
 */
export function threadSender(state: SenderPickState, firstFrom: string | null | undefined): ThreadSender {
  const email = cleanSenderEmail(firstFrom);
  const sender = state.senders.find((item) => item.email === email);
  if (!sender) return { sender: null, wait: `첫 메일을 보낸 메일함(${email || "주소 없음"})이 목록에 없어요` };
  if (sender.retired) return { sender: null, wait: `첫 메일을 보낸 메일함(${email})이 은퇴했어요`, retired: true };
  if (!sender.enabled) return { sender: null, wait: `첫 메일을 보낸 메일함(${email})이 꺼져 있어요` };
  const why = state.unavailable.get(email) ?? senderProblem(sender);
  if (why) return { sender: null, wait: `${email} · ${why}` };
  if (senderRoomLeft(sender, state.used.get(email) ?? 0) <= 0) return { sender: null, wait: `${email} 메일함이 오늘 하루 최대에 닿았어요` };
  return { sender, wait: null };
}

/** Mails the mailboxes that can send now may still send today, together (Infinity when one has no max of its own). */
export function senderRoomTotal(state: SenderPickState): number {
  let total = 0;
  for (const sender of state.senders) {
    if (!sendable(state, sender)) continue;
    total += senderRoomLeft(sender, state.used.get(sender.email) ?? 0);
  }
  return total;
}

/**
 * First mails the mailboxes may still send today, together: each one's room under its daily max and its cold cap
 * (`coldRoom`), less the follow-ups still planned from it today (`reserved`, by address), a domain's mailboxes together
 * at most `domainRoom`. The pace shares this over the day (sendPace.server.ts mailsToSendNow): with the daily maxes
 * alone (150 a mailbox, while a warming one may send 22) a day's mails went out within half an hour (Shaun 12/24).
 */
export function firstRoomTotal(state: SenderPickState, options: {
  reserved?: ReadonlyMap<string, number>; domainRoom?: (domain: string) => number;
} = {}): number {
  const byDomain = new Map<string, { room: number; reserved: number }>();
  for (const sender of state.senders) {
    if (!sendable(state, sender)) continue;
    const left = Math.max(0, Math.min(senderRoomLeft(sender, state.used.get(sender.email) ?? 0), state.coldRoom?.(sender.email) ?? Number.POSITIVE_INFINITY));
    const domain = senderDomain(sender.email);
    const sum = byDomain.get(domain) ?? { room: 0, reserved: 0 };
    byDomain.set(domain, { room: sum.room + left, reserved: sum.reserved + Math.min(left, options.reserved?.get(sender.email) ?? 0) });
  }
  let total = 0;
  for (const [domain, sum] of byDomain) {
    total += Math.max(0, Math.min(sum.room, options.domainRoom?.(domain) ?? Number.POSITIVE_INFINITY) - sum.reserved);
  }
  return total;
}

/** The list as /ops and the 설정 묶음 name it: "a@x.com (꺼짐) · b@y.com (하루 10통)". */
export function sendersLine(senders: readonly AgentSender[]): string {
  return senders.map((sender) => {
    const facts = [sender.retired ? "은퇴" : sender.enabled ? "" : "꺼짐", sender.dailyCap === null ? "" : `하루 ${sender.dailyCap}통`].filter(Boolean);
    return facts.length ? `${sender.email} (${facts.join(", ")})` : sender.email;
  }).join(" · ");
}
