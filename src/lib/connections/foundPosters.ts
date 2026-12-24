/**
 * What Harper already knows of whoever posted a piece of found work, from the mails it wrote them for others
 * (guests.ts). A post stays open in the collector's table until the collector sees it close, which for a post someone
 * wrote on a social network is never before 30 days. Whoever wrote it may have told Harper long before that the place
 * is taken, or not to write again, or their address may have turned out dead: the next person is not shown it.
 *
 * Read for the few posts about to be handed over, by the address of each: most addresses were never written to, and
 * for those this is one file that is not there. Nothing here calls a model, and nothing about who was introduced
 * before leaves this file.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { guestById, guestIdOf, guestMails, type Guest, type GuestMail } from "./guests";
import { asksFor } from "./requests";
import type { ConnectionStore } from "./types";

export const POSTER_NUMBERS = {
  /** Whether posts are left out by the first three reasons below. */
  on: true as boolean,
  /**
   * How many people may be waiting for an answer from one poster at once. A post whose poster has that many unanswered
   * introductions from the last `waitingDays` days is not handed to anyone else until they answer one. 0: no limit.
   * Not decided (docs/found-work-ko.md): Shaun's to set.
   */
  waiting: 0 as number,
  waitingDays: 14,
  /**
   * To how many people one post Harper can write to is handed at most, in `shownDays` days. People come in bursts: a
   * morning's default runs are made before anyone has pressed anything, so `waiting` alone does not keep one poster from
   * hearing of thirty people at once. Measured 2026-12-25 with 24 invented people of different trades in Korea and one
   * day's posts: five each, all with an address, were 49 different posts, and one of them went to seven of the 24. The
   * next closest take the place. 0: no limit. Not decided: Shaun's to set.
   */
  shownTo: 0 as number,
  shownDays: 30,
} as const;

/** filled: they wrote that the place is taken. stopped: they asked Harper not to write. dead: the mail to them did not go through. waiting: enough people wait for their answer. shown: enough people were handed this post. */
export type PosterStanding = "filled" | "stopped" | "dead" | "waiting" | "shown";

/** One empty file for each person a post was handed to: counted by the folder, so that many runs at once never wait for each other. */
export const shownFolder = (name: string) => `found-shown/${name}/`;
/** To how many others a post was handed lately. */
export async function shownToOthers(store: ConnectionStore, name: string, personId: string, now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - POSTER_NUMBERS.shownDays * 86_400_000).toISOString();
  return (await store.listFiles(shownFolder(name))).filter(file => file.body >= since && !file.path.endsWith(`/${personId}`)).length;
}

const FILLED = [
  /(?:이미|벌써|방금|지난\s?주에?|어제|최근에?)[^.!?\n]{0,16}(?:구했|구해졌|뽑았|채용했|정해졌|정했|찾았|충원)/,
  /(?:채용|모집|구인|충원|지원|접수)[^.!?\n]{0,8}(?:마감|완료|종료|끝났|마쳤|중단)/,
  /자리[^.!?\n]{0,8}(?:찼|채워|없어졌|마감)/,
  /\b(?:already|just|since|now|last week|recently)\b[^.!?\n]{0,30}\b(?:filled|hired|found (?:someone|somebody|a)|closed)\b/i,
  /\b(?:we(?:'ve| have)?|it(?:'s| is| has been)?|this|role|position|spot|job|opening|project)\b[^.!?\n]{0,24}\b(?:filled|been closed|is closed|no longer (?:open|available|hiring|looking))\b/i,
  /\bno longer (?:hiring|looking|recruiting)\b/i,
];
const NOT_FILLED = /(?:아직|안|못)\s?(?:구|뽑|정해|찾|채)|\b(?:not|hasn't|haven't|isn't|still)\b[^.!?\n]{0,16}\b(?:filled|closed|open|looking|hiring|found)\b/i;

/** Their own words in a mail, without what their mail program quoted below. */
const ownWords = (text: string) => text.split(/\n\s*(?:>|-{2,}\s*(?:original message|원본)|on .{5,80} wrote:|.{5,60}(?:작성|님이 .*썼습니다):)/i)[0];

/** Whether a mail of theirs says the work is taken. Unsure means no: the post then stays, and their Harper answers as before. */
export function saysFilled(text: string): boolean {
  const own = ownWords(text);
  return own.split(/(?<=[.!?\n])/).some(sentence => FILLED.some(pattern => pattern.test(sentence)) && !NOT_FILLED.test(sentence));
}

/** Where a poster stands by their thread, for a post that went up at `postedAt`. What they wrote before that was about another post. */
export function standingOf(guest: Pick<Guest, "stoppedAt">, mails: readonly GuestMail[], postedAt: string | null): Exclude<PosterStanding, "waiting" | "shown"> | null {
  if (guest.stoppedAt) return "stopped";
  if (mails.some(mail => mail.from === "guest" && (!postedAt || Date.parse(mail.at) >= Date.parse(postedAt)) && saysFilled(mail.text))) return "filled";
  const written = mails.filter(mail => mail.from === "harper" && mail.delivery);
  // One that failed may be the mail service's bad hour; an address nothing ever reached is not used again.
  return written.length > 0 && written.every(mail => mail.delivery === "failed") && !mails.some(mail => mail.from === "guest") ? "dead" : null;
}

/** The posts among these whose poster is known to be past asking, by post id. `unasked`: Harper is handed them without having asked for them. */
export async function posterStandings(admin: TalentAdminClient, store: ConnectionStore, items: ReadonlyArray<{ id: string; name: string; postedAt: string | null; address: string }>,
  options: { personId: string; unasked: boolean; now?: Date; waiting?: number; shownTo?: number }): Promise<Map<string, PosterStanding>> {
  const out = new Map<string, PosterStanding>();
  if (!POSTER_NUMBERS.on) return out;
  const now = options.now ?? new Date(), most = options.waiting ?? POSTER_NUMBERS.waiting, shownTo = options.shownTo ?? POSTER_NUMBERS.shownTo;
  await Promise.all(items.map(async item => {
    if (options.unasked && shownTo > 0 && await shownToOthers(store, item.name, options.personId, now) >= shownTo) { out.set(item.id, "shown"); return; }
    const guest = await guestById(store, guestIdOf(item.address));
    if (!guest) return;
    const standing = standingOf(guest, await guestMails(store, guest.id), item.postedAt);
    if (standing) { out.set(item.id, standing); return; }
    if (!options.unasked || most < 1) return;
    const since = new Date(now.getTime() - POSTER_NUMBERS.waitingDays * 86_400_000).toISOString();
    const waiting = (await asksFor(store, guest.id)).filter(ask => !ask.pair.answer && !ask.request.closedAt && ask.pair.startedAt >= since).length;
    if (waiting >= most) out.set(item.id, "waiting");
  }));
  return out;
}
