/**
 * #5 시드 점검 (E, Shaun 12/14, the spam restart): each sending mailbox sends a real first mail's copy to MailReach's
 * seed mailboxes (agent/mailreach.server.ts) and reads where each copy landed. talentharper.com has no Postmaster
 * numbers (too little mail), so this is how a mailbox's spam folder is seen. Pure: the step (seedChecks.server.ts),
 * the health gate (agent/healthGate.ts), the restart and /ops share it.
 *
 * - What counts: the personal Gmail seeds only (an address on gmail.com / googlemail.com; MailReach's free list has 6
 *   of its 28). Our recipients are mostly personal Gmail, and that is where the 12/11 drop was (23% → 3% page visits).
 *   A seed lands in the inbox (Gmail's main inbox), a tab (Promotions and the other tabs: not spam, but not the inbox
 *   either), the spam folder, or is missing (never received).
 * - Pass: at least PASS_SHARE of the personal Gmail seeds in the inbox (5 of 6); tabs do not count as the inbox.
 *   The restart (first mails back on) and a retired mailbox's return both want PASSES_IN_A_ROW passes in a row.
 * - Alarm (agent/healthGate.ts D): SPAM_ALARM or more personal Gmail seeds in the spam folder in one check.
 * - When (Korea time, inside the sending hours), by the mailbox's state (Shaun 12/14, agent/coldPlan.ts ColdState):
 *   시드 대기 or 자동 정지 every weekday (3 passes in 3 weekdays start or bring it back); 보내는 중 Mon/Wed/Fri; a retired
 *   mailbox Tue/Thu (its way back, agent/senders.ts); a mailbox without a plan every weekday while first mails are off
 *   and Mon/Wed/Fri once they are on. One check a mailbox a day; a check that failed before any seed went out may be
 *   tried once more an hour later.
 * - Every check is in the plain shape (② since 12/15, as every first mail: SEED_SHAPE; "styled" only on older rows) and
 *   takes MailReach's next seedlist (1–4), so all lists are seen over time.
 * - A seed-only experiment (SEED_VARIANTS, Shaun 12/15): for a few days a mailbox's checks go out changed (no
 *   List-Unsubscribe header, or the opt-out line asking for a reply instead of a link) to see what puts the plain mail in
 *   Gmail's tabs. Real mail is unchanged. A variant check never counts for turning a mailbox on (the 콜드 한도 일정's
 *   start, resume, raise and a retired mailbox's return read control checks only: seedVerdicts, passesInARow); its spam
 *   alarm may still stop one (agent/healthGate.ts reads the latest check, whatever it is: stopping is safe).
 * - The seeds get one mail each (one recipient per message, as a real first mail), SEEDS_PER_TICK a tick, so a
 *   check's mails are spread over a few ticks rather than sent at once.
 */

import type { ColdState, SeedVerdict } from "./coldPlan";

export type SeedShape = "styled" | "plain";
/** The shape every check is sent in since 12/15 (② plain, as every first mail: agent/copySlots.ts SHAPES). */
export const SEED_SHAPE: SeedShape = "plain";

/** A seed-only experiment's change to the seed mail (SEED_VARIANTS); "control" is the mail as real first mails go. */
export type SeedVariant = "control" | "no_list_unsubscribe" | "optout_by_reply";

/**
 * When the seed-only experiment began (12/15 14:00 KST): checks started before it were control mails, whatever their
 * day. Shaun 12/15: one more check on 12/15 itself, in the variant (seedCheckDue's `since`), so the first results come
 * that afternoon.
 */
export const SEED_VARIANTS_FROM = "2026-12-15T05:00:00Z";

/**
 * Seed-only experiments (Shaun 12/15): mailbox → the variant its checks use from the instant `from` until the
 * Korea-time day `until` (that day and after: control again). ashley@matchharper.com stays control as the comparison.
 * - no_list_unsubscribe: sent without the List-Unsubscribe / List-Unsubscribe-Post headers (the body opt-out link stays).
 * - optout_by_reply: the body opt-out line asks for a reply, no link (the headers stay): the Harper link is the only one.
 */
export const SEED_VARIANTS: Readonly<Record<string, { variant: Exclude<SeedVariant, "control">; from: string; until: string }>> = {
  "ashley@talentharper.com": { variant: "no_list_unsubscribe", from: SEED_VARIANTS_FROM, until: "2026-12-19" },
  "ashley.kim@talentharper.com": { variant: "optout_by_reply", from: SEED_VARIANTS_FROM, until: "2026-12-19" },
};

const VARIANT_LABEL: Record<Exclude<SeedVariant, "control">, string> = {
  no_list_unsubscribe: "시험: 수신 거부 헤더 없음",
  optout_by_reply: "시험: 수신 거부 링크 대신 답장",
};

/** A check's variant: the mailbox's experiment when the check started at or after `from`, before its `until` day (KST). */
export function seedCheckVariant(
  mailbox: string, startedAt: string | Date, variants: typeof SEED_VARIANTS = SEED_VARIANTS,
): SeedVariant {
  const planned = variants[mailbox.trim().toLowerCase()];
  if (!planned) return "control";
  const at = new Date(startedAt);
  if (at.getTime() < Date.parse(planned.from)) return "control";
  return kstParts(at).day < planned.until ? planned.variant : "control";
}

/**
 * The checks that count toward a mailbox's one check a day: today's, but for a mailbox whose experiment began today
 * only those since it began (Shaun 12/15: one more check that day, in the variant).
 */
export function checksForDue<T extends { createdAt: string }>(
  mailbox: string, today: readonly T[], variants: typeof SEED_VARIANTS = SEED_VARIANTS,
): T[] {
  const planned = variants[mailbox.trim().toLowerCase()];
  if (!planned) return [...today];
  const from = Date.parse(planned.from);
  return today.filter((check) => Date.parse(check.createdAt) >= from);
}

/** Whether a check is control (counts for turning a mailbox on); a variant check does not. */
export function controlCheck(check: Pick<SeedCheckSummary, "mailbox" | "createdAt">, variants: typeof SEED_VARIANTS = SEED_VARIANTS): boolean {
  return seedCheckVariant(check.mailbox, check.createdAt, variants) === "control";
}

/** The seed mail's List-Unsubscribe headers for a variant (none for no_list_unsubscribe), as a real first mail has them. */
export function seedListUnsubscribeHeaders(variant: SeedVariant, unsubscribeUrl: string, senderEmail: string): Record<string, string> {
  if (variant === "no_list_unsubscribe") return {};
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>, <mailto:${senderEmail}?subject=unsubscribe>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/** The opt-out link the seed mail's body carries: none for optout_by_reply (the line then asks for a reply). */
export function seedBodyOptOutUrl(variant: SeedVariant, unsubscribeUrl: string): string | null {
  return variant === "optout_by_reply" ? null : unsubscribeUrl;
}
export type SeedPlacement = "inbox" | "tab" | "spam" | "missing";
export type SeedCheckStatus = "starting" | "sending" | "waiting" | "done" | "failed";
/** Every seed of the check (MailReach's docs: send to all), or the personal Gmail ones alone (not tried yet). */
export type SeedScope = "all" | "personal_gmail";

/** One seed of a check: its address, MailReach's provider, whether ours went out, and where it landed (null: not yet). */
export type SeedResult = { email: string; provider: string | null; sent: boolean; receivedIn: string | null };

export type SeedCounts = { total: number; inbox: number; tabs: number; spam: number; missing: number };

export type SeedCheckSummary = SeedCounts & {
  id: string;
  mailbox: string;
  shape: SeedShape;
  seedlist: number | null;
  status: SeedCheckStatus;
  /** How many seeds our mails went to (of the check's list). */
  sentCount: number;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
};

/**
 * Only the personal Gmail seeds get our mail (12/14): 6 extra mails a check from a mailbox warming up at 10 a day, not 28.
 * Only those are scored anyway, and a check closes on its own seeds' placements (seedCheckClosesNow), not on MailReach's
 * completed flag. If the first checks read every seed "missing", MailReach does not score a partial send: set "all".
 */
export const SEED_SCOPE: SeedScope = "personal_gmail";
export const SEEDS_PER_TICK = 7;
/** After the last seed went out, how long the check waits for MailReach before what has not arrived counts missing. */
export const SEED_WAIT_MS = 30 * 60_000;
/** A check older than this is closed with what it has, whatever happened. */
export const SEED_MAX_AGE_MS = 3 * 60 * 60_000;
/** A check that failed before any seed went out may be tried again this long after, once a day. */
export const SEED_RETRY_MS = 60 * 60_000;
export const SEED_ATTEMPTS_A_DAY = 2;
export const PASS_SHARE = 0.8;
export const PASSES_IN_A_ROW = 3;
export const SPAM_ALARM = 2;
export const SEEDLISTS = 4;

const KST_OFFSET_MS = 9 * 3_600_000;

/** A personal Gmail address (gmail.com / googlemail.com). */
export function isPersonalGmail(email: string | null | undefined): boolean {
  const domain = String(email ?? "").trim().toLowerCase().split("@")[1] ?? "";
  return domain === "gmail.com" || domain === "googlemail.com";
}

/**
 * Where a copy landed, from MailReach's received_in (a folder name, e.g. INBOX or SPAM; null until received). Gmail's
 * tabs (Promotions, Updates, Social, Forums) and any other folder are a tab: not spam, not the inbox.
 */
export function seedPlacement(receivedIn: string | null | undefined): SeedPlacement {
  const folder = String(receivedIn ?? "").trim();
  if (!folder) return "missing";
  if (/spam|junk|bulk/i.test(folder)) return "spam";
  if (/^(inbox|primary)$/i.test(folder) || /category[_\s-]*primary/i.test(folder)) return "inbox";
  return "tab";
}

/** The personal Gmail seeds' counts (the seeds our mail went to; a seed we never sent to is not counted). */
export function seedCounts(results: readonly SeedResult[]): SeedCounts {
  const counts: SeedCounts = { total: 0, inbox: 0, tabs: 0, spam: 0, missing: 0 };
  for (const seed of results) {
    if (!seed.sent || !isPersonalGmail(seed.email)) continue;
    counts.total += 1;
    const place = seedPlacement(seed.receivedIn);
    if (place === "inbox") counts.inbox += 1;
    else if (place === "tab") counts.tabs += 1;
    else if (place === "spam") counts.spam += 1;
    else counts.missing += 1;
  }
  return counts;
}

/** The seeds a check sends to (SEED_SCOPE). */
export function seedRecipients(results: readonly SeedResult[], scope: SeedScope = SEED_SCOPE): SeedResult[] {
  return scope === "all" ? [...results] : results.filter((seed) => isPersonalGmail(seed.email));
}

/** A finished check that read at least one personal Gmail seed. */
export function seedCheckRead(check: Pick<SeedCheckSummary, "status" | "total">): boolean {
  return check.status === "done" && check.total > 0;
}

/** At least PASS_SHARE of the personal Gmail seeds in the inbox (tabs do not count). */
export function seedCheckPassed(check: Pick<SeedCheckSummary, "status" | "total" | "inbox">): boolean {
  return seedCheckRead(check) && check.inbox / check.total >= PASS_SHARE;
}

/** SPAM_ALARM or more personal Gmail seeds in the spam folder (agent/healthGate.ts D). */
export function seedSpamAlarm(check: Pick<SeedCheckSummary, "status" | "total" | "spam"> | null | undefined): boolean {
  return Boolean(check) && seedCheckRead(check as SeedCheckSummary) && (check as SeedCheckSummary).spam >= SPAM_ALARM;
}

/**
 * The last `n` checks that were read (newest first in `checks`) all passed: the restart's go (first mails back on)
 * and a retired mailbox's way back. Fewer than `n` read checks: not yet.
 */
export function passesInARow(checks: readonly SeedCheckSummary[], n = PASSES_IN_A_ROW): boolean {
  const read = checks.filter((check) => seedCheckRead(check) && controlCheck(check)).slice(0, n);
  return read.length === n && read.every(seedCheckPassed);
}

/**
 * The read control checks (newest first) as the 콜드 한도 일정's rules see them (agent/coldPlan.ts SeedVerdict): a
 * variant check (SEED_VARIANTS) never starts, resumes, raises or brings back a mailbox.
 */
export function seedVerdicts(checks: readonly SeedCheckSummary[]): SeedVerdict[] {
  return checks.filter((check) => seedCheckRead(check) && controlCheck(check)).map((check) => ({
    at: check.completedAt ?? check.createdAt, personalGmailTotal: check.total, personalGmailInbox: check.inbox, personalGmailSpam: check.spam,
    personalGmailTabs: check.tabs,
  }));
}

export const restartReady = (checks: readonly SeedCheckSummary[]): boolean => passesInARow(checks);
export const retiredMayReturn = (checks: readonly SeedCheckSummary[]): boolean => passesInARow(checks);

/** MailReach's next seedlist after the last check's (1 → 2 → 3 → 4 → 1). */
export function nextSeedlist(last: Pick<SeedCheckSummary, "seedlist"> | null | undefined): number {
  const previous = Number(last?.seedlist ?? 0);
  return Number.isInteger(previous) && previous >= 1 && previous <= SEEDLISTS ? (previous % SEEDLISTS) + 1 : 1;
}

/** Korea-time date (YYYY-MM-DD), weekday (0 = Sunday) and hour of a moment. */
export function kstParts(at: Date): { day: string; weekday: number; hour: number } {
  const kst = new Date(at.getTime() + KST_OFFSET_MS);
  return { day: kst.toISOString().slice(0, 10), weekday: kst.getUTCDay(), hour: kst.getUTCHours() };
}

/** The Korea-time weekdays a mailbox is checked on (`cold`: its schedule's state, agent/senders.ts coldState). */
export function seedWeekdays(args: { retired: boolean; firstMailsOn: boolean; cold?: ColdState | null }): readonly number[] {
  if (args.retired) return [2, 4];
  if (args.cold === "waiting" || args.cold === "auto_stopped") return [1, 2, 3, 4, 5];
  if (args.cold === "sending") return [1, 3, 5];
  return args.firstMailsOn ? [1, 3, 5] : [1, 2, 3, 4, 5];
}

/**
 * Whether a mailbox's check starts now: on its weekday, inside the sending hours, and none today yet (a check that
 * failed before any seed went out may be tried once more, SEED_RETRY_MS after it started). `today`: the mailbox's
 * checks started today (Korea time), newest first.
 */
export function seedCheckDue(args: {
  now: Date;
  retired: boolean;
  firstMailsOn: boolean;
  cold?: ColdState | null;
  window: { startHour: number; endHour: number };
  today: readonly Pick<SeedCheckSummary, "status" | "sentCount" | "createdAt">[];
}): boolean {
  const { weekday, hour } = kstParts(args.now);
  if (!seedWeekdays(args).includes(weekday)) return false;
  if (hour < args.window.startHour || hour >= args.window.endHour) return false;
  if (!args.today.length) return true;
  if (args.today.length >= SEED_ATTEMPTS_A_DAY) return false;
  const last = args.today[0];
  const failedBeforeSending = last.status === "failed" && last.sentCount === 0;
  return failedBeforeSending && args.now.getTime() - Date.parse(last.createdAt) >= SEED_RETRY_MS;
}

/** Whether a check that is waiting for MailReach is closed now (all read, waited long enough, or too old). */
export function seedCheckClosesNow(args: {
  now: Date; createdAt: string; lastSentAt: string | null; completed: boolean; results: readonly SeedResult[];
}): boolean {
  if (args.completed) return true;
  const sent = args.results.filter((seed) => seed.sent);
  if (sent.length && sent.every((seed) => seedPlacement(seed.receivedIn) !== "missing")) return true;
  const now = args.now.getTime();
  if (now - Date.parse(args.createdAt) >= SEED_MAX_AGE_MS) return true;
  return Boolean(args.lastSentAt) && now - Date.parse(args.lastSentAt as string) >= SEED_WAIT_MS;
}

/** "12/15" in Korea time. */
function kstShortDate(iso: string): string {
  const kst = new Date(Date.parse(iso) + KST_OFFSET_MS);
  return `${kst.getUTCMonth() + 1}/${kst.getUTCDate()}`;
}


/**
 * /ops, a mailbox's row: its latest check ("시드 점검 · 개인 Gmail 5/6 받은편지함 · 12/15"), alert when the spam folder
 * took SPAM_ALARM or more; a check in progress or one that failed says so. Null: no check yet.
 */
export function seedCheckLine(check: SeedCheckSummary | null | undefined): { text: string; alert: boolean } | null {
  if (!check) return null;
  const when = kstShortDate(check.completedAt ?? check.createdAt);
  if (check.status === "failed") return { text: `시드 점검을 하지 못했어요 · ${check.error ?? "이유 모름"} · ${when}`, alert: true };
  if (check.status !== "done") return { text: `시드 점검 중 (${check.sentCount}통 보냄) · ${when}`, alert: false };
  if (!check.total) return { text: `시드 점검 · 개인 Gmail 결과 없음 · ${when}`, alert: false };
  const extra = [
    check.tabs ? `탭 ${check.tabs}` : "", check.spam ? `스팸함 ${check.spam}` : "", check.missing ? `안 옴 ${check.missing}` : "",
  ].filter(Boolean).join(" · ");
  // What the check sent, when it is not today's plain first mail: a seed-only experiment, or the old styled shape.
  const variant = seedCheckVariant(check.mailbox, check.createdAt);
  const sent = variant !== "control" ? VARIANT_LABEL[variant] : check.shape === "styled" ? "모양 ①" : "";
  return {
    text: `시드 점검${sent ? ` · ${sent}` : ""} · 개인 Gmail ${check.inbox}/${check.total} 받은편지함${extra ? ` (${extra})` : ""} · ${when}`,
    alert: check.spam >= SPAM_ALARM || !seedCheckPassed(check),
  };
}
