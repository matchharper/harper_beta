/**
 * A meeting between two connected people.
 *
 * Harper sets it once both said a time works: it opens a Google Meet room, records the meeting as a fact, and sends
 * each of the two a calendar invitation by mail. Both people's Harper are then woken for it by the scan
 * (connectionWakes.ts): a day before it starts, and 30 minutes after it ends. What Harper says at any of these moments
 * is its own (skills/people-request, skills/asks); nothing here writes a message.
 *
 * Set again, a meeting is moved: the room and the invitation's id stay, so the entry in both calendars moves with it.
 *
 * The room is opened as Harper's own Google account through the service account the headhunter's calls use
 * (headhunter/src/live/meet.ts). That account may open Meet rooms and may not write to a calendar, so the invitation
 * is a mail with an .ics attachment, which mail programs show as an event to accept.
 */
import { createSign, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { guestById, guestMailGoesOut, guestReplyAddress } from "./guests";
import { readPersonCards } from "./people";
import { ConnectionError, loadRequest, loadRequests, mayActFor, type Wake } from "./requests";
import { pairKey, type Meeting, type PairState, type RequestState } from "./state";
import type { ConnectionStore } from "./types";

/** Minutes after a meeting ends until both people's Harper are woken to ask how it went (Hojin, 2026-12-22). */
export const AFTER_MEETING_MINUTES = 30;
/** Hours before a meeting starts when both are woken once. A meeting set later than this is not woken for beforehand: setting it was the news. */
export const BEFORE_MEETING_HOURS = 24;
/** Past this long after its time, a wake that did not go is history and nobody is woken for it. */
const LATE_WITHIN_MS = 86_400_000;

const HOUR_MS = 3_600_000;

// --- what reaches outside: the room and the mail ----------------------------------------------------------------

export type InvitationMail = {
  to: string;
  replyTo: string | null;
  subject: string;
  text: string;
  /** The .ics file, as text. */
  ics: string;
  cancelled: boolean;
  idempotencyKey: string;
};

export type MeetingWorld = {
  /** Opens a Google Meet room anyone with the link can enter, and returns its link. */
  openRoom(): Promise<string>;
  invite(mail: InvitationMail): Promise<void>;
};

/** Tests and evaluation runs take the room and the mail. Kept on globalThis like the store override. */
const OVERRIDE = Symbol.for("harper.connections.meetingWorld");
const held = globalThis as unknown as Record<symbol, Partial<MeetingWorld> | null | undefined>;
export function setMeetingWorld(world: Partial<MeetingWorld> | null) {
  held[OVERRIDE] = world;
}

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** The scope Harper's Google account is allowed for the service account (Workspace admin console). */
const MEET_SCOPE = "https://www.googleapis.com/auth/meetings.space.created";

/**
 * The service account that opens Meet rooms as a Workspace user: the one the headhunter's calls use (Meet rooms only,
 * no calendar). Its keys are in .env.meet.local beside .env.local, which Next does not load, so outside production
 * that file is read when the keys are not in the environment (as headhunter/src/config.ts does).
 */
function meetAccount() {
  const read = () => ({
    email: process.env.HEADHUNTER_GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim(),
    key: (process.env.HEADHUNTER_GOOGLE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim(),
    user: process.env.HEADHUNTER_MEET_USER?.trim(),
  });
  let account = read();
  if ((!account.email || !account.key || !account.user) && process.env.NODE_ENV !== "production" && existsSync(".env.meet.local")) {
    process.loadEnvFile(".env.meet.local");
    account = read();
  }
  return account;
}

async function googleToken() {
  const { email, key, user } = meetAccount();
  if (!email || !key || !user) throw new ConnectionError("no Google account is set up here to open Meet rooms, so no meeting was set and no invitation went out.");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({ iss: email, sub: user, scope: MEET_SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 600 }))}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64(signature)}` }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!data.access_token) throw new Error(`Google did not give a token for Meet rooms (${data.error ?? response.status})`);
  return data.access_token;
}

async function openMeetRoom(): Promise<string> {
  const response = await fetch("https://meet.googleapis.com/v2/spaces", {
    method: "POST",
    headers: { Authorization: `Bearer ${await googleToken()}`, "Content-Type": "application/json" },
    // Nobody from Harper is in the room to let the two in, so the link is the key.
    body: JSON.stringify({ config: { accessType: "OPEN", entryPointAccess: "ALL" } }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { meetingUri?: string; config?: { accessType?: string }; error?: { message?: string } };
  if (!response.ok || !data.meetingUri) throw new Error(`Google Meet answered ${response.status}: ${data.error?.message ?? "no room"}`);
  if (data.config?.accessType !== "OPEN") throw new Error(`the Workspace only allows Meet rooms of type ${data.config?.accessType ?? "unknown"}, which two guests cannot enter by themselves`);
  return data.meetingUri;
}

async function sendInvitation(mail: InvitationMail) {
  const { sendResendEmail } = await import("@/lib/email/send");
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;white-space:pre-wrap">${mail.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/(https:\/\/meet\.google\.com\/[a-z-]+)/g, '<a href="$1">$1</a>')}</div>`;
  const sent = await sendResendEmail({
    to: mail.to, replyTo: mail.replyTo, subject: mail.subject, text: mail.text, html,
    attachments: [{ filename: "invite.ics", content: Buffer.from(mail.ics, "utf8").toString("base64"), contentType: `text/calendar; charset=utf-8; method=${mail.cancelled ? "CANCEL" : "REQUEST"}` }],
    idempotencyKey: mail.idempotencyKey, mailKind: "service-notice", signal: AbortSignal.timeout(60_000),
  });
  if (!sent.id) throw new Error("Email provider returned no receipt");
}

const world = (): MeetingWorld => ({ openRoom: held[OVERRIDE]?.openRoom ?? openMeetRoom, invite: held[OVERRIDE]?.invite ?? sendInvitation });

// --- the invitation -----------------------------------------------------------------------------------------------

const icsTime = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([;,])/g, "\\$1");

/** One content line, folded at 75 octets as calendars expect. */
function folded(line: string) {
  const parts: string[] = [];
  let part = "";
  for (const char of line) {
    if (Buffer.byteLength(part + char, "utf8") > (parts.length ? 74 : 75)) {
      parts.push(part);
      part = "";
    }
    part += char;
  }
  return [...parts, part].join("\r\n ");
}

/** The calendar file both people get: one event with both as attendees. `sequence` rises with each change, so calendars replace the entry. */
export function invitationIcs(args: { meeting: Meeting; title: string; attendees: ReadonlyArray<{ name: string | null; email: string }>; cancelled: boolean; now: Date }): string {
  const { meeting } = args;
  return [
    "BEGIN:VCALENDAR", "PRODID:-//Harper//Connections//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", `METHOD:${args.cancelled ? "CANCEL" : "REQUEST"}`,
    "BEGIN:VEVENT",
    `UID:${meeting.uid}`,
    `SEQUENCE:${meeting.sequence + (args.cancelled ? 1 : 0)}`,
    `DTSTAMP:${icsTime(args.now.toISOString())}`,
    `DTSTART:${icsTime(meeting.start)}`,
    `DTEND:${icsTime(meeting.end)}`,
    `SUMMARY:${icsText(args.title)}`,
    `DESCRIPTION:${icsText(`Google Meet: ${meeting.link}`)}`,
    `LOCATION:${icsText(meeting.link)}`,
    "ORGANIZER;CN=Harper:mailto:hello@matchharper.com",
    ...args.attendees.map(person => `ATTENDEE;CN=${icsText(person.name || person.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${person.email}`),
    `STATUS:${args.cancelled ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT", "END:VCALENDAR",
  ].map(folded).join("\r\n") + "\r\n";
}

/** The time of a meeting as one person reads it: in their language and their time zone. */
export function meetingWhen(meeting: Pick<Meeting, "start" | "end">, locale: string, timeZone: string) {
  const korean = locale.startsWith("ko");
  const day = new Intl.DateTimeFormat(korean ? "ko-KR" : "en-US", { timeZone, dateStyle: "full" }).format(new Date(meeting.start));
  const clock = (iso: string) => new Intl.DateTimeFormat(korean ? "ko-KR" : "en-US", { timeZone, timeStyle: "short" }).format(new Date(iso));
  return `${day} ${clock(meeting.start)} ~ ${clock(meeting.end)} (${timeZone})`;
}

/** The mail around the calendar file: the other person, the time, the link. Harper's own words about the meeting come from its runs. */
function invitationText(args: { other: string; when: string; link: string; locale: string; cancelled: boolean; moved: boolean; guest: boolean }) {
  if (args.locale.startsWith("ko")) {
    const change = args.guest ? "시간을 바꾸거나 취소해야 하면 이 메일에 답장해 주세요." : "시간을 바꾸거나 취소해야 하면 Harper에게 알려 주세요.";
    return args.cancelled
      ? { subject: `[Harper] ${args.other}님과의 미팅이 취소되었어요`, text: `${args.other}님과의 미팅이 취소되었어요.\n\n취소된 일정: ${args.when}\n\n첨부한 파일을 열면 캘린더에서도 지워져요.` }
      : {
          subject: `[Harper] ${args.other}님과의 미팅${args.moved ? " 시간이 바뀌었어요" : ""} · ${args.when}`,
          text: `${args.other}님과의 미팅 ${args.moved ? "시간이 바뀌었어요" : "일정이에요"}.\n\n일시: ${args.when}\nGoogle Meet: ${args.link}\n\n첨부한 초대장을 열면 캘린더에 넣을 수 있어요. ${change}`,
        };
  }
  const change = args.guest ? "To move or cancel it, reply to this mail." : "To move or cancel it, tell Harper.";
  return args.cancelled
    ? { subject: `[Harper] Your meeting with ${args.other} was cancelled`, text: `Your meeting with ${args.other} was cancelled.\n\nIt was set for: ${args.when}\n\nOpening the attached file removes it from your calendar.` }
    : {
        subject: `[Harper] Your meeting with ${args.other}${args.moved ? " has moved" : ""} · ${args.when}`,
        text: `Your meeting with ${args.other}${args.moved ? " has moved" : ""}.\n\nWhen: ${args.when}\nGoogle Meet: ${args.link}\n\nThe attached invitation adds it to your calendar. ${change}`,
      };
}

/** What Harper writes to a person in, and the time zone their times are shown in. A guest's is what Harper noted when it first wrote to them. */
export async function readerOf(admin: TalentAdminClient, store: ConnectionStore, personId: string): Promise<{ locale: string; timeZone: string }> {
  const guest = await guestById(store, personId);
  if (guest) return { locale: guest.locale || "ko", timeZone: guest.timeZone || "Asia/Seoul" };
  const db = admin as any;
  const [{ data: setting }, { data: user }] = await Promise.all([
    db.from("talent_setting").select("preferred_locale").eq("user_id", personId).maybeSingle().then((result: any) => result, () => ({ data: null })),
    db.from("talent_users").select("time_zone,current_location,location").eq("user_id", personId).maybeSingle().then((result: any) => result, () => ({ data: null })),
  ]);
  const { contactTimeZone } = await import("@/lib/career/schedules/contactHours");
  return { locale: setting?.preferred_locale || "ko", timeZone: contactTimeZone(user, "Asia/Seoul") };
}

export type Invited = { personId: string; email: string | null; sent: boolean };

/**
 * Sends both people the invitation (or its cancellation). Never throws: the meeting is recorded, and so is who the
 * invitation was mailed to, so each side's Harper knows whether its person has the time and the link already.
 * A test account's mail goes nowhere and a guest is mailed only where replies come back (guests.ts), so those are
 * recorded and not sent.
 */
export async function inviteBoth(admin: TalentAdminClient, store: ConnectionStore, args: { request: RequestState; pair: PairState; meeting: Meeting; cancelled?: boolean; moved?: boolean; now?: Date }): Promise<Invited[]> {
  const { request, pair, meeting } = args;
  const askerId = pair.decidedBy ?? request.madeBy;
  const cards = await readPersonCards(admin, store, [askerId, pair.personId]);
  const people = [askerId, pair.personId].map(id => ({ id, card: cards.find(card => card.personId === id) }));
  const attendees = people.flatMap(({ card }) => (card?.email ? [{ name: card.name, email: card.email }] : []));
  const names = people.map(({ card }) => card?.name || card?.email || "Harper");
  const ics = invitationIcs({ meeting, title: names.join(" · "), attendees, cancelled: Boolean(args.cancelled), now: args.now ?? new Date() });
  const { isUndeliverableEmail } = await import("@/lib/testAccounts");
  const invited: Invited[] = [];
  for (const [index, { id, card }] of people.entries()) {
    const email = card?.email ?? null;
    const guest = await guestById(store, id);
    let sent = false;
    try {
      if (email && !card?.deleted && (held[OVERRIDE]?.invite || (!isUndeliverableEmail(email) && (!guest || guestMailGoesOut())))) {
        const reader = await readerOf(admin, store, id);
        const mail = invitationText({
          other: names[1 - index], when: meetingWhen(meeting, reader.locale, reader.timeZone), link: meeting.link, locale: reader.locale,
          cancelled: Boolean(args.cancelled), moved: Boolean(args.moved), guest: Boolean(guest),
        });
        await world().invite({
          to: email, replyTo: guest ? guestReplyAddress(guest.token) : null, ...mail, ics, cancelled: Boolean(args.cancelled),
          idempotencyKey: `connection-meeting:${pairKey(request.id, pair.personId)}:${id}:${meeting.start}:${args.cancelled ? "cancelled" : meeting.sequence}`,
        });
        sent = true;
      }
    } catch (error) {
      console.warn("[connections] invitation not sent", { requestId: request.id, error: error instanceof Error ? error.message : String(error) });
    }
    invited.push({ personId: id, email, sent });
  }
  if (!args.cancelled) await store.addFact({
    kind: "meeting_invited", requestId: request.id, personId: pair.personId,
    info: { start: meeting.start, sent: invited.filter(item => item.sent).map(item => item.personId) },
  });
  return invited;
}

// --- setting, moving, calling off -------------------------------------------------------------------------------

type Side = { requestId: string; personId: string; actorId: string; from: "requester" | "person" };

async function connectedPair(store: ConnectionStore, args: Side) {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle) throw new ConnectionError("That request does not exist.");
  const allowed = args.from === "requester" ? await mayActFor(store, bundle.request, args.actorId) : args.actorId === args.personId;
  const pair = bundle.pairs.find(item => item.personId === args.personId);
  if (!allowed || !pair) throw new ConnectionError(args.from === "requester" ? "That request has not reached that person." : "That request does not exist.");
  if (!pair.connectedAt) throw new ConnectionError("The two are not connected on this request. A meeting is set once the asking side decided to meet them.");
  return { request: bundle.request, pair };
}

/** Whose Harper hears what this side just did about the meeting. */
function otherSide(request: RequestState, pair: PairState, args: Side, kind: "meeting_set" | "meeting_cancelled"): Wake[] {
  const asker = pair.decidedBy ?? request.madeBy;
  if (args.from === "person") return [{ personId: asker, kind, requestId: request.id, otherId: pair.personId }];
  const wakes: Wake[] = [{ personId: pair.personId, kind, requestId: request.id, otherId: null }];
  // Another member of the room set it: the member who decided to meet is the one in the invitation.
  if (args.actorId !== asker) wakes.push({ personId: asker, kind, requestId: request.id, otherId: pair.personId });
  return wakes;
}

/**
 * Sets the meeting of a connected pair, or moves the one that stands. The room is opened once and kept.
 * Checked here: the two are connected, the caller is on one of the two sides, and the time is ahead and has a length.
 */
export async function setMeeting(store: ConnectionStore, args: Side & { start: Date; minutes: number; now?: Date }): Promise<{ request: RequestState; pair: PairState; meeting: Meeting; moved: boolean; changed: boolean; wakes: Wake[] }> {
  const { request, pair } = await connectedPair(store, args);
  const now = args.now ?? new Date();
  if (!Number.isFinite(args.start.getTime())) throw new ConnectionError("start is not a time. Write it with its UTC offset, such as 2026-12-24T15:00:00+09:00.");
  if (!Number.isFinite(args.minutes) || args.minutes <= 0) throw new ConnectionError("minutes is how long the meeting lasts, such as 30.");
  if (args.start.getTime() <= now.getTime()) throw new ConnectionError(`That time has passed: it is ${now.toISOString()} now.`);
  const start = args.start.toISOString();
  const end = new Date(args.start.getTime() + args.minutes * 60_000).toISOString();
  const standing = pair.meeting;
  if (standing && standing.start === start && standing.end === end) return { request, pair, meeting: standing, moved: false, changed: false, wakes: [] };
  const link = standing?.link ?? await world().openRoom();
  const fact = await store.addFact({
    kind: "meeting_set", requestId: request.id, personId: pair.personId, actorId: args.actorId,
    info: { start, end, link, uid: standing?.uid ?? `${randomUUID()}@matchharper.com`, sequence: standing ? standing.sequence + 1 : 0, from: args.from },
  });
  const next = (await loadRequest(store, request.id))!.pairs.find(item => item.personId === pair.personId)!;
  if (!fact || !next.meeting) throw new ConnectionError("The meeting could not be recorded. Try it once more.");
  return { request, pair: next, meeting: next.meeting, moved: Boolean(standing), changed: true, wakes: otherSide(request, next, args, "meeting_set") };
}

/** Calls off the meeting that stands. The two stay connected. */
export async function cancelMeeting(store: ConnectionStore, args: Side): Promise<{ request: RequestState; pair: PairState; meeting: Meeting; wakes: Wake[] }> {
  const { request, pair } = await connectedPair(store, args);
  if (!pair.meeting) throw new ConnectionError("No meeting is set for these two.");
  await store.addFact({ kind: "meeting_cancelled", requestId: request.id, personId: pair.personId, actorId: args.actorId, info: { from: args.from } });
  const next = (await loadRequest(store, request.id))!.pairs.find(item => item.personId === pair.personId)!;
  return { request, pair: next, meeting: pair.meeting, wakes: otherSide(request, next, args, "meeting_cancelled") };
}

// --- the two wakes around a meeting -------------------------------------------------------------------------------

export type MeetingWake = { wake: Wake; what: "before" | "after"; side: "ask" | "request"; request: RequestState; pair: PairState; meeting: Meeting };

/**
 * The meetings whose time has come for a wake that has not gone yet: each side once a day before the start, and each
 * side once 30 minutes after the end. Read from the facts that set a meeting, so a minute's scan reads little.
 */
export async function dueMeetingWakes(store: ConnectionStore, now: Date): Promise<MeetingWake[]> {
  const at = now.getTime();
  const near = (await store.facts({ kinds: ["meeting_set"] })).filter(fact => {
    const start = Date.parse(String(fact.info.start));
    const end = Date.parse(String(fact.info.end));
    return at >= start - BEFORE_MEETING_HOURS * HOUR_MS && at < end + AFTER_MEETING_MINUTES * 60_000 + LATE_WITHIN_MS;
  });
  const ids = [...new Set(near.flatMap(fact => (fact.requestId ? [fact.requestId] : [])))];
  const due: MeetingWake[] = [];
  for (const { request, pairs } of await loadRequests(store, ids)) {
    for (const pair of pairs) {
      const meeting = pair.meeting;
      if (!meeting) continue;
      const start = Date.parse(meeting.start);
      const after = Date.parse(meeting.end) + AFTER_MEETING_MINUTES * 60_000;
      const before = start - BEFORE_MEETING_HOURS * HOUR_MS;
      const what = at >= after && at < after + LATE_WITHIN_MS ? "after" as const
        : at >= before && at < start && Date.parse(meeting.setAt) <= before ? "before" as const : null;
      if (!what) continue;
      const asker = pair.decidedBy ?? request.madeBy;
      const kind = what === "before" ? "before_meeting" as const : "after_meeting" as const;
      const sides: Array<[MeetingWake["side"], Wake]> = [
        ["ask", { personId: pair.personId, kind, requestId: request.id, otherId: null }],
        ["request", { personId: asker, kind, requestId: request.id, otherId: pair.personId }],
      ];
      for (const [side, wake] of sides) if (!pair.meetingWoken.includes(`${what}:${side}`)) due.push({ wake, what, side, request, pair, meeting });
    }
  }
  return due;
}

/** Records that a side is woken for a meeting. False when another scan did it first. */
export async function noticeMeetingWake(store: ConnectionStore, due: MeetingWake): Promise<boolean> {
  return Boolean(await store.addFact({
    kind: "meeting_woken", requestId: due.request.id, personId: due.pair.personId, info: { what: due.what, side: due.side },
    key: `meeting-woken:${pairKey(due.request.id, due.pair.personId)}:${due.what}:${due.side}:${due.meeting.start}`,
  }));
}
