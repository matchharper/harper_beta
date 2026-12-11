/**
 * #5 Ashley's follow-up when a company does not answer an ask (Shaun 12/10: "회사 답이 없을때 팔로업을 해야하도록 설계해",
 * "부작용없이"; success is consent → follow-up → sign-up). An ask is a company mail that carried a candidate's question
 * or interest with their agreement (companyMail.ts askedPersonIds). When the company has not answered NUDGE_AFTER_HOURS
 * after the thread's last company mail (a weekend moved to Monday, Shaun 12/10 17:25), the thread gets one nudge: a
 * company mail in the same thread under every company mail rule (companyMail.ts runCompanyNudges). Each candidate it
 * raised again is told so in their own thread ("told"), and when still no answer has come by the close (the later of
 * CLOSE_AFTER_NUDGE_DAYS after the nudge and CLOSE_AFTER_ASK_DAYS after the ask) they get one last note that closes it
 * with the next step ("closed"). A thread that cannot be nudged (the company said stop or opted out, a mail bounced, the
 * posting closed …) gets no nudge, and its candidates only the closing note.
 * Once only: the nudge is a gtm_mails row whose id comes from its thread (one per thread, ever), and each notice is
 * marked on the thread's first company mail (company_mail.askFollowup, by "<personId>:<step>"). An ask older than
 * ASK_FOLLOWUP_MAX_AGE_DAYS never starts one, so a deploy or a switch turned back on brings no burst. Pure.
 */
import { normalizeOrgName } from "../cardPrivacy";
import type { SendZone } from "./sendZones";
import { SEND_TICK_MINUTES, kstWeekday } from "./sendTiming";

/** The company is nudged this long after the thread's last company mail (Shaun 12/10 17:25: 72시간). */
export const NUDGE_AFTER_HOURS = 72;
/** The closing note: at least this long after the nudge … */
export const CLOSE_AFTER_NUDGE_DAYS = 4;
/** … and at least this long after the ask. Also when the company wrote back, but nothing for this candidate. */
export const CLOSE_AFTER_ASK_DAYS = 7;
/** An ask older than this never starts a follow-up (no nudge raises it, no notice starts for it). */
export const ASK_FOLLOWUP_MAX_AGE_DAYS = 14;
/**
 * A nudge never raises an ask older than this (its closing note still fits inside ASK_FOLLOWUP_MAX_AGE_DAYS); an ask
 * whose thread could not be nudged by then (the company mailed every day, the day's caps full …) is closed without one.
 */
export const NUDGE_MAX_AGE_DAYS = ASK_FOLLOWUP_MAX_AGE_DAYS - CLOSE_AFTER_NUDGE_DAYS;
/** After this nothing more is done for an ask, started or not. */
export const ASK_FOLLOWUP_STOP_DAYS = 30;
/** Nudges one send tick sends at most (within companyMail.ts COMPANY_MAILS_PER_TICK, before the interest mails). */
export const NUDGES_PER_TICK = 2;
/** Nudges a Korea-time day at most, whatever is due (a deploy or an outage never sends a burst). */
export const NUDGES_A_DAY = 10;
/** Candidate notices one Ashley tick sends at most. */
export const ASK_NOTICES_PER_TICK = 5;
/** Sends of one notice at most (the first, and once more on a later tick); then a person takes it. */
export const ASK_NOTICE_TRIES = 2;
/** A notice claimed by a tick that died is taken again after this, with the same claim id (the provider key). */
export const ASK_NOTICE_CLAIM_STALE_MS = 15 * 60_000;
/** Ashley's tick starts the notices only with this much of its time left. */
export const ASK_NOTICE_MIN_LEFT_MS = 15_000;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * HOUR_MS;
const days = (n: number) => n * DAY_MS;

export type AskStep = "told" | "closed";

/** A notice's state on the thread's first company mail (company_mail.askFollowup["<personId>:<step>"]). */
export type AskMark =
  | { state: "pending"; at: string; claimId: string; tries?: number }
  | { state: "done"; at: string; how: "mail" | "reply" | "skipped"; why?: string | null; providerId?: string | null; claimId?: string | null }
  | { state: "failed"; at: string; claimId: string; tries: number; error?: string | null };
export type AskMarks = Record<string, AskMark>;

export const askMarkKey = (personId: string, step: AskStep) => `${personId}:${step}`;

/** The marks as stored (company_mail.askFollowup), the ones that are not readable left out. */
export function parseAskMarks(value: unknown): AskMarks {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const marks: AskMarks = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const mark = raw as Record<string, unknown>;
    const at = typeof mark.at === "string" ? mark.at : "";
    if (!at) continue;
    const claimId = typeof mark.claimId === "string" ? mark.claimId : "";
    const tries = Number.isFinite(Number(mark.tries)) ? Math.max(0, Math.floor(Number(mark.tries))) : 0;
    if (mark.state === "pending" && claimId) marks[key] = { state: "pending", at, claimId, tries };
    else if (mark.state === "failed" && claimId) {
      marks[key] = { state: "failed", at, claimId, tries, error: typeof mark.error === "string" ? mark.error : null };
    } else if (mark.state === "done") {
      const how = mark.how === "mail" || mark.how === "reply" ? mark.how : "skipped";
      marks[key] = {
        state: "done", at, how, why: typeof mark.why === "string" ? mark.why : null,
        providerId: typeof mark.providerId === "string" ? mark.providerId : null, claimId: claimId || null,
      };
    }
  }
  return marks;
}

/**
 * When a thread's nudge is due: NUDGE_AFTER_HOURS after its last company mail; a moment on a Korea-time weekend moves
 * to that Monday's start (Shaun 12/10 17:25: "72시간이 지나는게 주말이면 월요일로"). The send window does the rest: the
 * nudge goes in Korea's sending hours on a sending day.
 */
export function nudgeDueAt(lastMailAt: string | Date): Date {
  const due = new Date(lastMailAt).getTime() + NUDGE_AFTER_HOURS * HOUR_MS;
  if (!Number.isFinite(due)) return new Date(Number.NaN);
  const weekday = kstWeekday(new Date(due));
  if (weekday !== 6 && weekday !== 0) return new Date(due);
  const monday = due + (weekday === 6 ? 2 : 1) * DAY_MS;
  return new Date(Math.floor((monday + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS);
}

/** Ashley's tick looks at the follow-ups each half hour (a tick starting in the first five minutes). */
export const askFollowupTick = (now: Date) => now.getUTCMinutes() % 30 < SEND_TICK_MINUTES;

/** One ask: a candidate a company mail of the thread carried, from when, and whether a question went with them. */
export type AskThreadAsk = { personId: string; askedAt: string; question: boolean };

/** A company thread with asks, as askFollowup.server.ts reads it. */
export type AskThread = {
  /** The thread's first company mail (its marks are on it). */
  rootId: string;
  postingUrl: string;
  companyName: string;
  postingTitle: string;
  toEmail: string;
  /** The thread's last company mail other than the nudge (sending or sent): the nudge's clock. */
  lastMailAt: string;
  /** The thread's nudge, if one was made (failed: the provider refused it). */
  nudge: { id: string; status: "sending" | "sent" | "failed"; at: string; personIds: string[] } | null;
  asks: AskThreadAsk[];
  marks: AskMarks;
  /** The company's mails in the thread: one Ashley has not decided yet, one she stopped on, any at all. */
  company: { undecided: boolean; stopped: boolean; wrote: boolean };
  /** Candidates the company's words reached (gtm_agent_relays of the thread). */
  relayed: string[];
  /**
   * A mail can still reach the company: not opted out, nothing bounced or complained, not blocked. The company mails'
   * complaint brake is not counted: it is a wait (the nudge goes once Ops lifts it), not this company's answer.
   */
  reachable: boolean;
  /** The posting is still open (null: not read, or not known). */
  postingOpen: boolean | null;
  /** A person on the team wrote in the company's conversation. */
  humanOwned: boolean;
};

/** What the follow-up needs to know about a candidate. */
export type AskCandidate = {
  personId: string;
  /** Opted out or bounced. */
  stopped: boolean;
  isTest: boolean;
  /** Left Harper (a deleted account and no live one): never mailed again (AGENTS 12/9). */
  withdrawn: boolean;
  /** A mail of theirs Ashley has not answered yet: her answer comes first. */
  undecidedInbound: boolean;
  /** The latest Ashley mail that went to them: one after the nudge already said it (the context told her). */
  ashleyMailAt: string | null;
};

export type AskNoticeKey = { threadRootId: string; personId: string; step: AskStep };

/** followed: asked once more, no answer; silent: no answer (no nudge went); unreachable: no answer can come; posting_closed: and the posting closed. */
export type AskItemKind = "followed" | "silent" | "unreachable" | "posting_closed";
/**
 * later: the closing note may say "나중에라도 답이 오면 전해 드릴게요" — a late answer can still come and be relayed (not
 * when the company said stop, opted out or bounced, or the posting closed: AGENTS 12/7, say only what will happen).
 */
export type AskNoticeItem = { companyName: string; question: boolean; kind: AskItemKind; later: boolean };

/** One notice mail for a candidate: one step, for one or more asks (each its own thread). */
export type AskNotice = {
  personId: string;
  step: AskStep;
  keys: AskNoticeKey[];
  items: AskNoticeItem[];
  /** The earliest ask it is about: a person's mail to the candidate since then means a person has the conversation. */
  since: string;
  /** A notice a tick claimed and did not finish: the same claim id again (the provider key), so it never goes twice. */
  claimId: string | null;
  /** That claim was taken then and never ended (a tick that died): a mail Ashley sent the address since may be it. */
  claimedAt: string | null;
  tries: number;
};

/** A step that ends without a mail: covered by a reply of Ashley's, or skipped (why). */
export type AskEnd = { key: AskNoticeKey; how: "reply" | "skipped"; why: string };

/** How a step ended, as marked: the notice went (its provider id), a reply of Ashley's said it, or skipped (why). */
export type AskDoneMark = { how: "mail" | "reply" | "skipped"; why?: string | null; providerId?: string | null; claimId?: string | null };

/** What Ashley's tick reads and marks for the notices (agent/askFollowup.server.ts askFollowupIo). */
export type AskFollowupIo = {
  /** The /ops switch (settings.signals.askFollowup). */
  enabled: boolean;
  /** What is due now (planAskFollowups over the threads, read once per call). */
  plan: (now: Date) => Promise<Pick<AskPlan, "notices" | "ends">>;
  /** All-or-nothing: these asks' step taken for one mail (pending, the claim id); false when one is taken or done. */
  claim: (keys: readonly AskNoticeKey[], claimId: string) => Promise<boolean>;
  /** The steps ended (done, how). */
  end: (keys: readonly AskNoticeKey[], mark: AskDoneMark) => Promise<void>;
  /** The claimed mail did not go: failed, tries + 1 (a later tick tries again, ASK_NOTICE_TRIES at most). */
  release: (keys: readonly AskNoticeKey[], claimId: string, error: string) => Promise<void>;
  newClaimId: () => string;
  /** The candidate's notice hours are open now (sendZones.ts askNoticeWindow: their weekday daytime). */
  windowOpen: (zone: SendZone, at: Date) => boolean;
  /** An Ashley mail went to the address after `since` (a claim a dead tick left: its mail may have gone). */
  mailedSince: (email: string, since: string) => Promise<boolean>;
};

/** A thread whose nudge is due, with the asks it raises again. */
export type ThreadNudge = { threadRootId: string; postingUrl: string; personIds: string[]; dueAt: string };

export type AskPlan = { nudges: ThreadNudge[]; notices: AskNotice[]; ends: AskEnd[] };

/** The kinds whose closing note can carry "나중에라도 답이 오면 전해 드릴게요" while the thread can still be answered. */
export const laterLineFits = (kind: AskItemKind) => kind === "followed" || kind === "silent";

/** Done, or tried ASK_NOTICE_TRIES times (a person took it). */
const finished = (mark: AskMark | undefined) => mark?.state === "done" || (mark?.state === "failed" && mark.tries >= ASK_NOTICE_TRIES);

type OpenStep = { claimId: string | null; claimedAt: string | null; tries: number };

/** Whether a step may be taken now by its mark, and with which claim id (a stale claim or a failed send: the same one). */
function openStep(mark: AskMark | undefined, now: number): OpenStep | null {
  if (!mark) return { claimId: null, claimedAt: null, tries: 0 };
  if (mark.state === "done") return null;
  if (mark.state === "pending") {
    return now - Date.parse(mark.at) >= ASK_NOTICE_CLAIM_STALE_MS ? { claimId: mark.claimId, claimedAt: mark.at, tries: mark.tries ?? 0 } : null;
  }
  return mark.tries < ASK_NOTICE_TRIES ? { claimId: mark.claimId, claimedAt: null, tries: mark.tries } : null;
}

type ThreadState = "nudged" | "nudging" | "nudge_failed" | "unreachable" | "posting_closed" | "company_wrote" | "silent";

function threadState(thread: AskThread): ThreadState {
  if (thread.nudge?.status === "sent") return "nudged";
  if (thread.nudge?.status === "sending") return "nudging";
  if (thread.nudge?.status === "failed") return "nudge_failed";
  if (!thread.reachable || thread.company.stopped) return "unreachable";
  if (thread.postingOpen === false) return "posting_closed";
  if (thread.company.wrote || thread.humanOwned) return "company_wrote";
  return "silent";
}

type DueStep = OpenStep & { key: AskNoticeKey; item: AskNoticeItem; askedAt: string };

/**
 * What is due now: the nudges (one per thread, raising its open asks again), the candidate notices (one per candidate
 * and step, for all their asks due), and the steps that end without a mail. Per ask:
 * - the company's words reached the candidate (a relay): it is over;
 * - the candidate opted out, bounced, left Harper or is a test: it is over, nothing more goes;
 * - the company wrote in the thread and Ashley has not decided it yet: everything in the thread waits for her;
 * - nudged with it: "told" now (unless an Ashley mail since the nudge said it), closed at the later of nudge +
 *   CLOSE_AFTER_NUDGE_DAYS and ask + CLOSE_AFTER_ASK_DAYS ("followed");
 * - the company cannot be reached, said stop, or the nudge failed: closed when the nudge would have been due
 *   ("unreachable"); the posting closed: the same, saying so ("posting_closed");
 * - the company wrote (or a person did) and nothing reached the candidate: closed at ask + CLOSE_AFTER_ASK_DAYS;
 * - silent: the nudge is due from nudgeDueAt while the ask is at most NUDGE_MAX_AGE_DAYS old; past that, closed.
 * "told" and "closed" due together: only "closed". A candidate whose own mail waits for Ashley's answer waits.
 */
export function planAskFollowups(input: {
  now: Date;
  threads: readonly AskThread[];
  candidates: ReadonlyMap<string, AskCandidate>;
}): AskPlan {
  const now = input.now.getTime();
  const nudges: ThreadNudge[] = [];
  const ends: AskEnd[] = [];
  const due: DueStep[] = [];
  for (const thread of input.threads) {
    if (thread.company.undecided) continue;
    const nudgeDue = nudgeDueAt(thread.lastMailAt).getTime();
    const state = threadState(thread);
    // An answer can still come (and be relayed): not after the company said stop, opted out or bounced, or the posting closed.
    const answerable = thread.reachable && !thread.company.stopped && thread.postingOpen !== false;
    const raise: string[] = [];
    for (const ask of thread.asks) {
      const askedAt = Date.parse(ask.askedAt);
      if (!Number.isFinite(askedAt)) continue;
      const age = now - askedAt;
      const toldMark = thread.marks[askMarkKey(ask.personId, "told")];
      const closedMark = thread.marks[askMarkKey(ask.personId, "closed")];
      const covered = thread.nudge?.status === "sent" && thread.nudge.personIds.includes(ask.personId);
      const started = covered || Boolean(toldMark) || Boolean(closedMark);
      if (age > days(ASK_FOLLOWUP_STOP_DAYS) || (!started && age > days(ASK_FOLLOWUP_MAX_AGE_DAYS))) continue;
      if (finished(closedMark)) continue;
      const key = (step: AskStep): AskNoticeKey => ({ threadRootId: thread.rootId, personId: ask.personId, step });
      if (thread.relayed.includes(ask.personId)) {
        ends.push({ key: key("closed"), how: "skipped", why: "answered" });
        continue;
      }
      const candidate = input.candidates.get(ask.personId);
      const gone = !candidate ? "no_person" : candidate.withdrawn ? "withdrawn" : candidate.isTest ? "test" : candidate.stopped ? "stopped" : null;
      if (gone || !candidate) {
        ends.push({ key: key("closed"), how: "skipped", why: gone ?? "no_person" });
        continue;
      }

      let closeAt: number | null = null;
      let kind: AskItemKind = "silent";
      let tell = false;
      if (state === "nudged") {
        const nudgedAt = Date.parse(thread.nudge!.at);
        if (covered) {
          closeAt = Math.max(nudgedAt + days(CLOSE_AFTER_NUDGE_DAYS), askedAt + days(CLOSE_AFTER_ASK_DAYS));
          kind = "followed";
          tell = true;
        } else {
          // Asked after the thread's one nudge (or left out of it): no second nudge, closed a week after the ask.
          closeAt = askedAt + days(CLOSE_AFTER_ASK_DAYS);
        }
      } else if (state === "nudge_failed") {
        closeAt = Date.parse(thread.nudge!.at);
        kind = "unreachable";
      } else if (state === "unreachable") {
        closeAt = nudgeDue;
        kind = "unreachable";
      } else if (state === "posting_closed") {
        closeAt = nudgeDue;
        kind = "posting_closed";
      } else if (state === "company_wrote") {
        closeAt = askedAt + days(CLOSE_AFTER_ASK_DAYS);
      } else if (state === "silent") {
        if (age > days(NUDGE_MAX_AGE_DAYS)) closeAt = askedAt + days(NUDGE_MAX_AGE_DAYS);
        else if (now >= nudgeDue && !started) raise.push(ask.personId);
      }
      // A mail of theirs waits for Ashley's answer: it comes first (and her context says where the ask stands).
      if (candidate.undecidedInbound) continue;
      const item: AskNoticeItem = { companyName: thread.companyName, question: ask.question, kind, later: laterLineFits(kind) && answerable };
      if (closeAt !== null && now >= closeAt) {
        if (tell && !finished(toldMark)) ends.push({ key: key("told"), how: "skipped", why: "merged" });
        const open = openStep(closedMark, now);
        if (open) due.push({ key: key("closed"), item, askedAt: ask.askedAt, ...open });
        continue;
      }
      if (!tell || finished(toldMark)) continue;
      const ashleySince = candidate.ashleyMailAt ? Date.parse(candidate.ashleyMailAt) : Number.NaN;
      if (!toldMark && Number.isFinite(ashleySince) && ashleySince > Date.parse(thread.nudge!.at)) {
        ends.push({ key: key("told"), how: "reply", why: "ashley_mailed_after_nudge" });
        continue;
      }
      const open = openStep(toldMark, now);
      if (open) due.push({ key: key("told"), item, askedAt: ask.askedAt, ...open });
    }
    if (raise.length) {
      nudges.push({ threadRootId: thread.rootId, postingUrl: thread.postingUrl, personIds: raise, dueAt: new Date(nudgeDue).toISOString() });
    }
  }
  nudges.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return { nudges, notices: groupNotices(due), ends };
}

/** One notice per candidate, step and claim (a claim taken again keeps its own asks), "told" first, oldest ask first. */
function groupNotices(due: readonly DueStep[]): AskNotice[] {
  const groups = new Map<string, DueStep[]>();
  for (const step of due) {
    const id = `${step.key.personId}|${step.key.step}|${step.claimId ?? ""}`;
    groups.set(id, [...(groups.get(id) ?? []), step]);
  }
  const notices = [...groups.values()].map((steps): AskNotice => {
    const items: AskNoticeItem[] = [];
    const seen = new Set<string>();
    for (const { item } of [...steps].sort((a, b) => a.askedAt.localeCompare(b.askedAt))) {
      const id = `${normalizeOrgName(item.companyName) || item.companyName}|${item.kind}|${item.question}|${item.later}`;
      if (seen.has(id)) continue;
      seen.add(id);
      items.push(item);
    }
    return {
      personId: steps[0].key.personId, step: steps[0].key.step, keys: steps.map((step) => step.key), items,
      since: steps.map((step) => step.askedAt).sort()[0], claimId: steps[0].claimId,
      claimedAt: steps.map((step) => step.claimedAt).filter((at): at is string => Boolean(at)).sort()[0] ?? null,
      tries: Math.max(...steps.map((step) => step.tries)),
    };
  });
  return notices.sort((a, b) => (a.step === b.step ? a.since.localeCompare(b.since) : a.step === "told" ? -1 : 1));
}
