/**
 * #5 first mail in sentence slots (F, Shaun and Chris approved the copy 12/14; doc 'F 문구 초안'): an external posting's
 * first mail picks, per person, a subject (1 of 7), one sentence for each of six body slots (1 of 3 each) and an HTML
 * shape (② plain only since 12/15), so the frame every mail shares (subject, intro, lead, link line, closing, HTML) is not one fixed text
 * Gmail can group (the postings and their fit lines already differ per person). Pure: the renderer, the sender and the
 * tests share it.
 *
 * - Every ① is Chris's copy (render.ts COPY) as it is: a mail with all ① is today's mail word for word.
 * - A person's picks are a fixed hash of their row id, one key per slot, so a mail rendered twice (a send asked again)
 *   is the same and the slots do not line up with each other or with the A/B tests (experiments.ts).
 * - Only the 보내는 이유 slot says it is a mail ("메일 드립니다", "연락드려요"); the 첫 문장 slot's ②③ end without it, so
 *   any lead goes with any reason. The count words follow the postings the mail shows (세/두/한 곳, these three/both).
 * - Greeting, postings list, thanks, signature and the opt-out line stay as they are. The picks are kept on the mail's
 *   "sent" line (events[].copy) so /ops can count page visits and replies per slot.
 * - To add sentences later, add options to a slot (Chris reads the new sentences only); the picks of people already
 *   mailed stay readable as numbers.
 */
import { stableUnit } from "./experiments";

export type CopyShape = "styled" | "plain";
export const COPY_SLOTS = ["subject", "intro", "lead", "why", "link", "ask", "close"] as const;
export type CopySlot = (typeof COPY_SLOTS)[number];

/** What a first mail took: each slot's option (1-based, as the doc numbers them) and its HTML shape. */
export type FirstMailPicks = Record<CopySlot, number> & { shape: CopyShape };

/** Today's mail: every ①, plain (the Ops preview, other offers, tests). */
export const ALL_FIRST: FirstMailPicks = { subject: 1, intro: 1, lead: 1, why: 1, link: 1, ask: 1, close: 1, shape: "plain" };

const KEY = "first_mail_copy_v2";
/**
 * The shapes a first mail is picked from: only ② "plain" since 12/15 (Shaun). Seed checks 12/14–12/15: ① "styled" put
 * personal-Gmail seeds in spam 6/6, 6/6 and 3/6, ② none. "styled" stays a CopyShape so mails sent in it still read.
 */
export const SHAPES: readonly CopyShape[] = ["plain"];

const KO_COUNT = ["", "한", "두", "세", "네", "다섯"];
const EN_COUNT = ["", "one", "two", "three", "four", "five"];
const koCount = (count: number) => KO_COUNT[count] ?? String(count);
const enCount = (count: number) => EN_COUNT[count] ?? String(count);

/** "을" after a final consonant (or a Latin word read with one), "를" otherwise (as render.ts). */
function objectParticle(word: string): string {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0) - 0xac00;
  if (code >= 0 && code < 11172) return code % 28 !== 0 ? "을" : "를";
  return /(?:[lmn]|ng)$/i.test(word.trim()) ? "을" : "를";
}

const firstName = (sender: string) => sender.trim().split(/\s+/)[0] || sender;

type Slots = {
  /** (name as the mail greets them, postings shown) → subject; en subjects get their first letter capitalized. */
  subject: ReadonlyArray<(name: string | null, count: number) => string>;
  intro: ReadonlyArray<(sender: string) => string>;
  lead: ReadonlyArray<(focus: string) => string>;
  /** `lead`: the mail has a lead sentence (en "these three" after it, "these three teams" without). */
  why: ReadonlyArray<(name: string | null, count: number, lead: boolean) => string>;
  link: ReadonlyArray<{ gathered: (count: number) => string; open: (count: number) => string }>;
  ask: readonly string[];
  close: readonly string[];
};

/**
 * The slots' sentences, ① first. ① of each repeats render.ts COPY's word for word (copySlots.test.ts: a mail with all
 * ① renders as the mail without picks does), so a change to COPY's ① is made here too.
 */
export const COPY_SLOT_TEXT: Record<"ko" | "en", Slots> = {
  ko: {
    subject: [
      (name) => `${name ? `${name}님께 ` : ""}소개드리고 싶은 팀이 있어 연락드려요`,
      (name) => `${name ? `${name}님, ` : ""}잘 맞을 것 같은 팀이 있어서요`,
      (name) => `${name ? `${name}님 ` : ""}이력에 맞는 자리가 보여서 연락드려요`,
      (name, count) => `${name ? `${name}님, ` : ""}요즘 사람을 찾는 팀 ${count > 1 ? "몇 곳" : "한 곳"} 전해 드려요`,
      (name, count) => `${name ? `${name}님께 ` : ""}맞을 만한 ${count > 1 ? "자리를 모아 봤어요" : "자리가 있어요"}`,
      (name) => `${name ? `${name}님, ` : ""}한번 보시면 좋을 팀이 있어요`,
      (name) => `${name ? `${name}님, ` : ""}함께 보시면 좋을 자리가 있어 메일 드려요`,
    ],
    intro: [
      (sender) => `Harper에서 회사 채용을 돕고 있는 ${sender}입니다.`,
      (sender) => `Harper에서 채용 쪽 일을 하고 있는 ${sender}입니다.`,
      (sender) => `Harper의 ${sender}입니다.`,
    ],
    lead: [
      (focus) => `${focus}${objectParticle(focus)} 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요.`,
      (focus) => `요즘 ${focus} 경험이 있는 분을 찾는 팀들이 있어요.`,
      (focus) => `${focus}${objectParticle(focus)} 직접 해 오신 분을 찾고 있는 팀이 몇 곳 있어요.`,
    ],
    why: [
      (name, count) => `${name ? `${name}님 ` : ""}이력을 보고 이 ${count > 1 ? `${koCount(count)} ` : ""}팀이 잘 맞겠다 싶어서 메일 드립니다.`,
      (name, count) => `${name ? `${name}님 ` : ""}이력과 잘 맞을 것 같은 ${count > 1 ? `${koCount(count)} 곳` : "한 곳"}을 골라 봤어요.`,
      (name, count) => `${name ? `${name}님 ` : ""}이력을 보니 이 ${count > 1 ? `${koCount(count)} ` : ""}팀과 잘 맞으실 것 같아 연락드려요.`,
    ],
    link: [
      {
        gathered: (count) => `${count > 1 ? `${koCount(count)} 곳` : "자세한"} 내용은 여기에 모아뒀어요.`,
        open: (count) => `${count > 1 ? `${count}곳 ` : ""}자세히 보기`,
      },
      {
        gathered: (count) => (count > 1 ? `${koCount(count)} 곳 모두 여기에서 한 번에 보실 수 있어요.` : "자세한 내용은 여기에서 보실 수 있어요."),
        open: (count) => (count > 1 ? `${count}곳 보기` : "자세히 보기"),
      },
      {
        gathered: () => "자세한 내용은 여기에 정리해 뒀어요.",
        open: (count) => `${count > 1 ? `${count}곳 ` : ""}자세히 보기`,
      },
    ],
    ask: [
      "보시고 궁금한 점 있으면 이 메일에 편하게 물어봐 주세요.",
      "궁금한 게 있으면 이 메일로 답장 주세요.",
      "보시다가 궁금한 점이 생기면 편하게 답장 주세요.",
    ],
    close: [
      "지금은 생각이 없으시면 그냥 넘기셔도 괜찮아요.",
      "지금은 때가 아니면 편하게 넘기셔도 돼요.",
      "관심이 없으시면 이 메일은 넘기셔도 괜찮아요.",
    ],
  },
  en: {
    subject: [
      (name, count) => `${name ? `${name}, ` : ""}${count > 1 ? "a few teams" : "a team"} I'd like to introduce you to`,
      (name, count) => `${name ? `${name}, ` : ""}${count > 1 ? "a few roles that look like a good fit" : "a role that looks like a good fit"}`,
      (name, count) => `${count > 1 ? "A few teams" : "A team"} you might want to know about${name ? `, ${name}` : ""}`,
      (name, count) => `${name ? `${name}, ` : ""}${count > 1 ? "some teams that are hiring right now" : "a team that's hiring right now"}`,
      (name, count) => `${name ? `${name}, ` : ""}${count > 1 ? "sharing a few roles with you" : "sharing a role with you"}`,
      (name, count) => `${name ? `${name}, ` : ""}${count > 1 ? "a few openings worth a look" : "an opening worth a look"}`,
      (name, count) => `${count > 1 ? "Some teams" : "A team"} I'd like to put on your radar${name ? `, ${name}` : ""}`,
    ],
    intro: [
      (sender) => `I'm ${firstName(sender)} from Harper, where I help companies with their hiring.`,
      (sender) => `I'm ${firstName(sender)}, and I work on recruiting at Harper.`,
      (sender) => `${firstName(sender)} here from Harper.`,
    ],
    lead: [
      (focus) => `A few teams are currently looking for someone with hands-on ownership of ${focus}.`,
      (focus) => `Some teams are hiring people who have owned ${focus} hands-on.`,
      (focus) => `A few teams are looking for someone with real experience in ${focus}.`,
    ],
    why: [
      (_name, count, lead) => {
        const teams = lead ? count > 1 ? `these ${enCount(count)}` : "this one" : count > 1 ? `these ${enCount(count)} teams` : "this team";
        return `Looking at your background, I thought ${teams} would be a good fit for you, so I wanted to reach out.`;
      },
      (_name, count, lead) => {
        if (lead) return `${count > 1 ? `${capitalize(enCount(count))} of them` : "One of them"} looked like a good match for your background.`;
        return `${count > 1 ? `These ${enCount(count)} teams` : "This team"} looked like a good match for your background.`;
      },
      (_name, count, lead) => {
        const teams = lead ? count > 1 ? `these ${enCount(count)}` : "this one" : count > 1 ? `these ${enCount(count)} teams` : "this team";
        return `Based on your background, ${teams} seemed worth sharing with you.`;
      },
    ],
    link: [
      {
        gathered: (count) => (count > 2 ? `I've put the details for all ${enCount(count)} in one place.`
          : count === 2 ? "I've put the details for both in one place." : "I've put all the details here."),
        open: (count) => (count > 2 ? `See all ${count} roles` : count === 2 ? "See both roles" : "See the details"),
      },
      {
        gathered: (count) => (count > 2 ? `You can see all ${enCount(count)} in one place here.`
          : count === 2 ? "You can see both in one place here." : "You can see the details here."),
        open: (count) => (count > 2 ? `See all ${count} roles` : count === 2 ? "See both roles" : "See the details"),
      },
      {
        gathered: () => "The details are all here.",
        open: (count) => (count > 2 ? `See all ${count} roles` : count === 2 ? "See both roles" : "See the details"),
      },
    ],
    ask: [
      "Once you've had a look, feel free to reply with any questions.",
      "If anything catches your eye, just reply here with questions.",
      "Happy to answer any questions over email.",
    ],
    close: [
      "And if you're not thinking about a move right now, it's totally fine to let this one pass.",
      "And if the timing isn't right, no worries at all.",
      "If now's not the time, feel free to skip this one.",
    ],
  },
};

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How many options each slot has (the same in both languages). */
export function slotSize(slot: CopySlot): number {
  return COPY_SLOT_TEXT.ko[slot].length;
}

/** A person's picks: a fixed hash per slot (1-based options) and per shape. */
export function firstMailPicks(personId: string): FirstMailPicks {
  const pick = (slot: string, size: number) => Math.min(size, Math.floor(stableUnit(`${KEY}:${slot}:${personId}`) * size) + 1);
  const picks = Object.fromEntries(COPY_SLOTS.map((slot) => [slot, pick(slot, slotSize(slot))])) as Record<CopySlot, number>;
  return { ...picks, shape: SHAPES[pick("shape", SHAPES.length) - 1] };
}

/** An option of a slot, 1-based, kept inside the slot (a number from an older, longer list reads as its last). */
export function slotOption<T>(options: readonly T[], pick: number): T {
  return options[Math.min(options.length, Math.max(1, Math.floor(pick))) - 1];
}

/**
 * The focus of a stored lead written in ① (compose.server.ts writes agentLeadLine's ①; English drafts before 11/19
 * carry the older forms), or null when the lead is the writer's own sentence (it stays as written).
 */
export function leadFocus(language: "ko" | "en", lead: string): string | null {
  const text = lead.trim();
  if (language === "ko") {
    const found = /^(.+?)(?:을|를) 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요\.$/.exec(text);
    return found?.[1]?.trim() || null;
  }
  const found = /^A few teams are (?:currently looking for someone with hands-on ownership of (.+)|looking for someone (?:who has owned (.+) hands-on|with hands-on experience in (.+)))\.$/
    .exec(text);
  return (found?.[1] ?? found?.[2] ?? found?.[3])?.trim() || null;
}
