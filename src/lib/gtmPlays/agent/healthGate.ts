/**
 * #5 메일함 건강 게이트 (D, Shaun 12/14, the spam restart): signs that a mailbox's mail is going to the spam folder
 * before bounces or complaints show it (agent/tickRules.ts brakeReason counts only those). One that shows stops that
 * mailbox through its brake (agent/senders.ts: off with why, Slack; Ops turns it on again), and when half or more of a
 * domain's mailboxes are stopped so, the rest of that domain stops too. Pure: healthGate.server.ts reads the numbers.
 *
 * The signs, each only with enough mail behind it (fewer: no judgment). The rates (페이지 방문, 수신 거부, 답장) count
 * only beyond chance (rateEvidence.ts, Shaun 12/24): a warming mailbox sends ~22 a day, so 2 opt-outs in 60 mails, or a
 * quiet holiday, stopped it by luck. The seed check stops it at once, as before.
 * - 시드: the mailbox's latest seed check put SEED_SPAM (2) or more personal Gmail seeds in the spam folder
 *   (agent/seedChecks.ts).
 * - 페이지 방문: the personal Gmail first mails of the last 2 days (each a full day old) were opened on the invite page
 *   within 24 hours at less than half the rate of the 7 days before, with VISIT_MIN (30) mails on both sides. A mailbox
 *   with fewer recent mails is judged by its domain's numbers (12/11: the drop was the domain's).
 * - 수신 거부: more than 3% of its mails of the last 7 days opted out, with UNSUB_MIN (50) mails.
 * - 답장: the first mails of the last 7 days (each 2 days old) were answered within 48 hours at less than a third of
 *   the rate of the 14 days before, with REPLY_MIN (100) mails on both sides.
 * Everything counts from when Ops last turned the mailbox on again (its brake's `since`), so a mailbox turned on again
 * is not stopped again by the numbers that stopped it.
 */

import { surelyOver, surelyUnder } from "./rateEvidence";
import { SPAM_ALARM, seedSpamAlarm, type SeedCheckSummary } from "./seedChecks";

export const VISIT_MIN = 30;
export const VISIT_DROP = 0.5;
export const UNSUB_MIN = 50;
export const UNSUB_MAX = 0.03;
export const REPLY_MIN = 100;
export const REPLY_DROP = 1 / 3;
export const SEED_SPAM = SPAM_ALARM;
/** Half or more of a domain's mailboxes stopped by a brake: the whole domain stops. */
export const DOMAIN_STOP_SHARE = 0.5;

/** Recent and earlier counts of one rate. */
export type RateWindow = { recentSent: number; recentHits: number; baseSent: number; baseHits: number };

export type MailboxHealthStats = {
  /** Personal Gmail first mails and their invite-page visits within 24 hours (last 2 days vs the 7 before). */
  visit: RateWindow;
  /** Mails of the last 7 days and their opt-outs. */
  unsubscribe: { sent: number; unsubscribed: number };
  /** First mails and their replies within 48 hours (last 7 days vs the 14 before). */
  reply: RateWindow;
};

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const rate = (hits: number, sent: number) => (sent > 0 ? hits / sent : 0);

/**
 * The drop rule: enough mail on both sides, an earlier rate above zero, and the recent rate below `share` of it beyond
 * chance (a real move to the spam folder takes visits to ~2%, 12/11: 1 visit in 40 mails still shows it).
 */
function dropped(window: RateWindow, min: number, share: number): boolean {
  if (window.recentSent < min || window.baseSent < min) return false;
  const base = rate(window.baseHits, window.baseSent);
  return base > 0 && surelyUnder(window.recentHits, window.recentSent, base * share);
}

/**
 * Why a mailbox should stop (Korean, for its brake line and Slack), or null. `domainVisit`: its domain's visit
 * numbers, used when the mailbox's own recent mails are fewer than VISIT_MIN.
 */
export function mailboxHealthReason(args: {
  mailbox: string;
  stats: MailboxHealthStats;
  domainVisit?: RateWindow | null;
  /** Its latest seed check that finished (counted only when it finished after the mailbox was last turned on). */
  seed?: SeedCheckSummary | null;
}): string | null {
  const { mailbox, stats } = args;
  const reasons: string[] = [];
  if (seedSpamAlarm(args.seed)) {
    const seed = args.seed as SeedCheckSummary;
    reasons.push(`시드 점검에서 개인 Gmail ${seed.total}개 중 ${seed.spam}개가 스팸함`);
  }
  const ownVisit = stats.visit.recentSent >= VISIT_MIN;
  const visit = ownVisit ? stats.visit : args.domainVisit ?? null;
  if (visit && dropped(visit, VISIT_MIN, VISIT_DROP)) {
    reasons.push(`${ownVisit ? "" : "도메인 전체 "}개인 Gmail 페이지 방문율이 최근 2일 ${pct(rate(visit.recentHits, visit.recentSent))}`
      + ` (직전 7일 ${pct(rate(visit.baseHits, visit.baseSent))}의 절반 아래)`);
  }
  const unsub = stats.unsubscribe;
  if (unsub.sent >= UNSUB_MIN && surelyOver(unsub.unsubscribed, unsub.sent, UNSUB_MAX)) {
    reasons.push(`최근 7일 수신 거부 ${pct(rate(unsub.unsubscribed, unsub.sent))} (${unsub.unsubscribed}/${unsub.sent}통)`);
  }
  if (dropped(stats.reply, REPLY_MIN, REPLY_DROP)) {
    reasons.push(`48시간 안 답장률이 최근 7일 ${pct(rate(stats.reply.recentHits, stats.reply.recentSent))}`
      + ` (직전 14일 ${pct(rate(stats.reply.baseHits, stats.reply.baseSent))}의 1/3 아래)`);
  }
  return reasons.length ? `메일함 ${mailbox} 건강 신호 · ${reasons.join(" · ")}` : null;
}

export type DomainMailbox = {
  email: string;
  /** When its brake stopped it, while it stays stopped (agent/senders.ts senderBraked); null: not stopped by a brake. */
  brakedAt: number | null;
  /** When Ops last turned it on again after a brake (its brake's `since`); null: never. */
  since: number | null;
  /** On in the list (and not stopped). */
  on: boolean;
};

/**
 * The domains to stop: among each domain's listed mailboxes that are not retired, half or more stopped by a brake, and
 * the ones still on. A mailbox Ops turned on again after the domain stopped stays on until another mailbox of the
 * domain is stopped after that (else the stopped half would stop it again on the next tick). Returns domain → the
 * mailboxes to stop, with the line said for them.
 */
export function domainsToStop(mailboxes: readonly DomainMailbox[]): Map<string, { on: string[]; reason: string }> {
  const byDomain = new Map<string, DomainMailbox[]>();
  for (const mailbox of mailboxes) {
    const domain = mailbox.email.split("@")[1] ?? "";
    if (domain) byDomain.set(domain, [...(byDomain.get(domain) ?? []), mailbox]);
  }
  const stops = new Map<string, { on: string[]; reason: string }>();
  for (const [domain, list] of byDomain) {
    const stopped = list.filter((item) => item.brakedAt !== null);
    if (!stopped.length || stopped.length / list.length < DOMAIN_STOP_SHARE) continue;
    const latest = Math.max(...stopped.map((item) => item.brakedAt as number));
    const on = list.filter((item) => item.on && item.brakedAt === null && latest > (item.since ?? Number.NEGATIVE_INFINITY))
      .map((item) => item.email);
    if (!on.length) continue;
    stops.set(domain, { on, reason: `${domain} 메일함 ${list.length}개 중 ${stopped.length}개가 자동으로 멈춰서, 이 도메인의 나머지 메일함도 멈췄어요` });
  }
  return stops;
}
