/**
 * #5 mail: one fixed form for every first mail (Shaun 11/18, as Chris asked: no personalized subject or opening; the
 * name, the one kind of work the teams look for and the postings are the only parts that change), in Harper's mail
 * layout. Since 12/14 (F, agent/copySlots.ts) an external posting's first mail picks its subject, its six frame
 * sentences and its HTML shape per person from Chris-approved options; all ① is the one form below. Pure: the
 * composer, the sender, the Ops preview and tests share it.
 */
import { renderReplyEmail } from "@/lib/email/runtime/format";
import { gtmOptOutMarkdown } from "../shared";
import { mailPersonName, mailPlainText, withoutLinks } from "./mailRules";
import type { AgentOffer } from "./channels";
import { eventDay } from "./events";
import type { AgentCopyArm, AgentFormArm } from "./experiments";
import { COPY_SLOT_TEXT, leadFocus, slotOption, type CopyShape, type FirstMailPicks } from "./copySlots";
import { postingBulletMarkdown, postingHeadMarkdown } from "./postingFrame";
import type { AgentOfferEvent, AgentPosting } from "./types";

export type AgentMailLanguage = "ko" | "en";

const KO_COUNT = ["", "한", "두", "세", "네", "다섯"];
const EN_COUNT = ["", "one", "two", "three", "four", "five"];

/**
 * The words of the mail (Shaun 11/18). Korean:
 *   제목: 유나님께 소개드리고 싶은 팀이 있어 연락드려요
 *   안녕하세요, 유나님. / Harper에서 회사 채용을 돕고 있는 Ashly입니다.
 *   디자인 시스템을 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요. 유나님 이력을 보고 이 세 팀이 잘 맞겠다 싶어서 메일 드립니다.
 *   (the postings) / 세 곳 내용은 여기에 모아뒀어요. [3곳 자세히 보기] / the ask / 감사합니다. / sign-off / opt-out
 * A name left out when unknown; the count words follow the postings the mail shows.
 */
const COPY = {
  ko: {
    subject: (name: string | null) => `${name ? `${name}님께 ` : ""}소개드리고 싶은 팀이 있어 연락드려요`,
    greeting: (name: string | null) => (name ? `안녕하세요, ${name}님.` : "안녕하세요."),
    intro: (sender: string) => `Harper에서 회사 채용을 돕고 있는 ${sender}입니다.`,
    lead: (focus: string) => `${focus}${objectParticle(focus)} 직접 맡아 오신 분을 찾는 팀이 요즘 몇 곳 있어요.`,
    why: (name: string | null, count: number, _lead?: boolean) =>
      `${name ? `${name}님 ` : ""}이력을 보고 이 ${count > 1 ? `${KO_COUNT[count] ?? count} ` : ""}팀이 잘 맞겠다 싶어서 메일 드립니다.`,
    gathered: (count: number) => `${count > 1 ? `${KO_COUNT[count] ?? count} 곳` : "자세한"} 내용은 여기에 모아뒀어요.`,
    open: (count: number) => `${count > 1 ? `${count}곳 ` : ""}자세히 보기`,
    ask: ["보시고 궁금한 점 있으면 이 메일에 편하게 물어봐 주세요.", "지금은 생각이 없으시면 그냥 넘기셔도 괜찮아요."],
    thanks: "감사합니다.",
    signOff: (sender: string) => [`${sender ? `${sender} 드림` : ""}`, "Talent Partner, Harper · matchharper.com"],
  },
  en: {
    subject: (name: string | null, count: number) => `${name ? `${name}, ` : ""}${count > 1 ? "a few teams" : "a team"} I'd like to introduce you to`,
    greeting: (name: string | null) => (name ? `Hi ${name},` : "Hi there,"),
    // Each line says what Chris's Korean line says (Shaun 11/19), in plain English.
    intro: (sender: string) => `I'm ${firstName(sender) ?? sender} from Harper, where I help companies with their hiring.`,
    lead: (focus: string) => `A few teams are currently looking for someone with hands-on ownership of ${focus}.`,
    // 이 (세) 팀 → "this one" / "these three" after the lead (a few teams, the ones listed below); without it, "this team".
    why: (_name: string | null, count: number, lead?: boolean) => {
      const teams = lead
        ? count > 1 ? `these ${EN_COUNT[count] ?? count}` : "this one"
        : count > 1 ? `these ${EN_COUNT[count] ?? count} teams` : "this team";
      return `Looking at your background, I thought ${teams} would be a good fit for you, so I wanted to reach out.`;
    },
    gathered: (count: number) => (count > 2 ? `I've put the details for all ${EN_COUNT[count] ?? count} in one place.`
      : count === 2 ? "I've put the details for both in one place." : "I've put all the details here."),
    open: (count: number) => (count > 2 ? `See all ${count} roles` : count === 2 ? "See both roles" : "See the details"),
    ask: [
      "Once you've had a look, feel free to reply with any questions.",
      "And if you're not thinking about a move right now, it's totally fine to let this one pass.",
    ],
    thanks: "Thanks,",
    signOff: (sender: string) => [sender, "Talent Partner, Harper · matchharper.com"],
  },
} as const;

/**
 * The other two first mails (Shaun 11/23, the offer the person's intent picks: agent/channels.ts offerOf), in the same
 * layout, greeting, sign-off and opt-out as the posting mail:
 *   상담 (career or résumé help asked for; no postings): what they seem to be working on, what Harper does for it, one
 *   link to start;
 *   일반 (the purchased DB, event-seeking posts): up to 2 fitting postings and up to 2 upcoming events (events first for
 *   someone who asked for events), what joining gets them (postings that keep coming, 대신 지원), one link.
 */
const OFFER_COPY = {
  ko: {
    coaching: {
      subject: (name: string | null) => `${name ? `${name}님, ` : ""}커리어 고민 같이 봐 드릴 수 있어요`,
      intro: (sender: string) => `Harper에서 커리어와 이직을 돕고 있는 ${sender}입니다.`,
      lead: (focus: string) => (focus ? `${focus}${objectParticle(focus)} 고민하고 계신 것 같아 연락드려요.` : "커리어 고민이 있으신 것 같아 연락드려요."),
      offer: [
        "Harper에 이력서나 LinkedIn 프로필을 올려 주시면 바로 첨삭과 다음 방향 상담을 받아 보실 수 있어요.",
        "상담은 무료이고, 원하실 때 맞는 공고도 같이 찾아 드려요.",
      ],
      open: "상담 받아 보기",
      ask: ["궁금한 점 있으면 이 메일에 편하게 물어봐 주세요.", "지금은 괜찮으시면 그냥 넘기셔도 돼요."],
    },
    general: {
      // One posting or event is enough for a general mail: no word of how many.
      subject: (name: string | null) => `${name ? `${name}님께 ` : ""}맞을 만한 기회를 모아 봤어요`,
      lead: (name: string | null) => `${name ? `${name}님 ` : ""}이력을 보고 요즘 맞을 만한 기회를 골라 봤어요.`,
      postings: "지금 사람을 찾는 팀",
      events: "다가오는 행사",
      join: "Harper에 가입하시면 맞는 공고를 계속 받아 보실 수 있고, 원하시면 지원도 대신 해 드려요.",
      gathered: "자세한 내용은 여기에 모아뒀어요.",
      open: "자세히 보기",
    },
    online: "온라인",
  },
  en: {
    coaching: {
      subject: (name: string | null) => `${name ? `${name}, ` : ""}happy to help with your next career step`,
      intro: (sender: string) => `I'm ${firstName(sender) ?? sender} from Harper, where I help people with their careers and job moves.`,
      lead: (focus: string) => (focus ? `It sounded like you're working on ${focus}, so I wanted to reach out.`
        : "It sounded like you're thinking about your next career step, so I wanted to reach out."),
      offer: [
        "If you add your résumé or LinkedIn profile on Harper, you can get feedback on it and talk through your next step right away.",
        "It's free, and we can also look for roles that fit whenever you want.",
      ],
      open: "Get started",
      ask: ["Feel free to reply with any questions.", "And if now isn't a good time, it's totally fine to let this one pass."],
    },
    general: {
      subject: (name: string | null) => `${name ? `${name}, ` : ""}opportunities that might fit you`,
      lead: (_name: string | null) => "Looking at your background, I picked out what might fit you right now.",
      postings: "Teams hiring now",
      events: "Upcoming events",
      join: "If you join Harper, you'll keep getting roles that fit you, and we can apply on your behalf whenever you want.",
      gathered: "I've put all the details here.",
      open: "See the details",
    },
    online: "Online",
  },
} as const;

/**
 * 첫 메일 문구 B (Shaun 12/9, the A/B of agent/experiments.ts FIRST_MAIL_COPY_TEST), for an external posting's mail:
 * two lines differ from Chris's copy. The intro says Ashley matches people with teams instead of helping companies
 * hire, which made people wait for an introduction to the company that Harper does not make for an external posting;
 * and before the link, what joining gets them (the general mail's join line: roles keep coming, Harper applies for
 * them). Everything else (subject, lead, why, postings, ask, sign-off) is A's.
 */
const COPY_B = {
  ko: {
    intro: (sender: string) => `Harper에서 인재 매칭을 맡고 있는 ${sender}입니다.`,
    join: OFFER_COPY.ko.general.join,
  },
  en: {
    intro: (sender: string) => `I'm ${firstName(sender) ?? sender} from Harper, where I match people with teams that are hiring.`,
    join: OFFER_COPY.en.general.join,
  },
} as const;

/**
 * 공고 보여 주는 모양 B (Shaun 12/9, POSTING_FORM_TEST): the first posting as now (its head and what the company and
 * the role do), then the others on one line each under a line that counts them. The first is the pick's best fit.
 */
const FORM_B = {
  ko: { others: (count: number) => `함께 보시면 좋을 ${KO_COUNT[count] ?? count} 곳도 더 있어요.` },
  en: { others: (count: number) => `And ${count > 1 ? `${EN_COUNT[count] ?? count} more` : "one more"} worth a look:` },
} as const;

/** The postings as the mail lists them: all alike (A), or the first with its summary and the rest on one line (B). */
function postingsMarkdown(postings: readonly AgentPosting[], language: AgentMailLanguage, form: AgentFormArm | undefined): string {
  if (form !== "b" || postings.length < 2) return postings.map(postingBulletMarkdown).join("\n\n");
  const [first, ...rest] = postings;
  return [postingBulletMarkdown(first), escapeMarkdown(FORM_B[language].others(rest.length)), rest.map(postingHeadMarkdown).join("\n")].join("\n\n");
}

/**
 * A job-page request's mail (agent/request.ts; decided 11/24): someone asked on Harper's job page for postings like the
 * one they were looking at, and left their CV or LinkedIn profile. The posting mail's layout, greeting, intro, list,
 * link and sign-off; what changes: the request sentence instead of "이력을 보고 … 연락드려요", the join line instead of
 * "그냥 넘기셔도 괜찮아요", and an opt-out line that also covers "요청하지 않으셨거나". Korean:
 *   제목: 유나님, 요청하신 비슷한 공고 3곳이에요
 *   안녕하세요, 유나님. / Harper에서 회사 채용을 돕고 있는 Ashley Kim입니다.
 *   Harper에서 보신 예시데이터웍스 · 백엔드 엔지니어 공고에서 비슷한 공고를 요청해 주셔서 메일 드려요. 남겨 주신 이력서를 보고
 *   잘 맞을 만한 세 팀을 골랐어요.
 *   (the postings) / 세 곳 내용은 여기에 모아뒀어요. [3곳 자세히 보기] / the join line / the ask / 감사합니다. / sign-off
 * A mail that goes out a day or more after the request (it waited for postings to open: request.ts REQUEST_RECHECK_DAYS)
 * opens with the late line instead.
 */
const REQUEST_COPY = {
  ko: {
    subject: (name: string | null, count: number) => `${name ? `${name}님, ` : ""}요청하신 비슷한 공고 ${count}곳이에요`,
    asked: (seed: string) => `Harper에서 보신 ${seed} 공고에서 비슷한 공고를 요청해 주셔서 메일 드려요.`,
    late: (day: string, seed: string) => `${day}에 요청하신 ${seed} 공고와 비슷한 공고가 새로 열려서 메일 드려요.`,
    picked: (material: AgentRequestMaterial, count: number) => {
      const teams = `${count > 1 ? `${KO_COUNT[count] ?? count} ` : "한 "}팀`;
      if (material === "posting") return `보신 공고와 비슷한 ${teams}을 골랐어요.`;
      const given = material === "cv" ? "이력서" : "LinkedIn 프로필";
      return `남겨 주신 ${given}${objectParticle(given)} 보고 잘 맞을 만한 ${teams}을 골랐어요.`;
    },
    join: "Harper에 가입하시면 맞는 공고를 계속 받아 보실 수 있고, 원하시면 지원도 대신 해 드려요.",
    ask: "보시고 궁금한 점 있으면 이 메일에 편하게 물어봐 주세요.",
    optOut: (url: string | null | undefined) => (url
      ? `*요청하지 않으셨거나 이런 메일을 더 받지 않으시려면 [여기](${url})를 눌러 주세요.*`
      : "*요청하지 않으셨거나 이런 메일을 더 받지 않으시려면 답장으로 알려 주세요.*"),
  },
  en: {
    subject: (name: string | null, count: number) =>
      `${name ? `${name}, ` : ""}the ${count > 1 ? `${count} similar roles` : "similar role"} you asked for`,
    asked: (seed: AgentRequestSeed) => `You asked on Harper for roles similar to ${seed.title} at ${seed.company}`,
    late: (day: string, seed: AgentRequestSeed) =>
      `On ${day} you asked for roles like ${seed.title} at ${seed.company}; similar ones have opened, so here they are.`,
    picked: (material: AgentRequestMaterial, count: number) => {
      const teams = count > 1 ? `${EN_COUNT[count] ?? count} teams` : "one team";
      if (material === "posting") return `so I picked ${teams} with similar roles.`;
      return `so I picked ${teams} that fit the ${material === "cv" ? "CV" : "LinkedIn profile"} you shared.`;
    },
    /** The late line's own follow-on, as one sentence of its own. */
    pickedAfterLate: (material: AgentRequestMaterial, count: number) => {
      const teams = count > 1 ? `these ${EN_COUNT[count] ?? count} teams` : "this team";
      if (material === "posting") return `I picked ${teams} with roles like that one.`;
      return `I picked ${teams} to fit the ${material === "cv" ? "CV" : "LinkedIn profile"} you shared.`;
    },
    join: "If you join Harper, you'll keep getting roles that fit you, and we can apply on your behalf whenever you want.",
    ask: "Once you've had a look, feel free to reply with any questions.",
    optOut: (url: string | null | undefined) => (url
      ? `*If you didn't ask for this or would rather not hear from Harper again, [unsubscribe here](${url}).*`
      : "*If you didn't ask for this or would rather not hear from Harper again, just reply and let me know.*"),
  },
} as const;

/** What a request's person left: their CV, their LinkedIn profile, or nothing readable (picked from the posting alone). */
export type AgentRequestMaterial = "cv" | "linkedin" | "posting";

/** The posting a request was made from, as the mail names it. */
export type AgentRequestSeed = { company: string; title: string };

/** A job-page request's facts the mail needs (agent/request.ts requestMailFacts). */
export type AgentRequestMail = {
  seed: AgentRequestSeed;
  material: AgentRequestMaterial;
  /** When they asked, as the late line names it ("11월 24일", "November 24"); null when the mail goes the same day. */
  lateDay: string | null;
};

/** "을" after a final consonant (or a Latin word read with one: l, m, n, ng), "를" otherwise. */
function objectParticle(word: string): string {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0) - 0xac00;
  if (code >= 0 && code < 11172) return code % 28 !== 0 ? "을" : "를";
  return /(?:[lmn]|ng)$/i.test(word.trim()) ? "을" : "를";
}

/** The first name an English mail greets ("Jane Doe" → "Jane"). */
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || null;

/** The mail's name for the person, as the subject and the greeting use it (mailRules.ts mailPersonName). */
function greetingName(language: AgentMailLanguage, name: string | null | undefined): string | null {
  const clean = mailPersonName(name ?? null);
  return language === "en" ? firstName(clean) : clean;
}

/** The first mail's subject: one form for everyone, the name when known (a job-page request's own form). */
export function agentSubject(args: { language: AgentMailLanguage; name: string | null; count: number; offer?: AgentOffer; request?: boolean }): string {
  const name = greetingName(args.language, args.name);
  if (args.request) {
    const subject = REQUEST_COPY[args.language].subject(name, Math.max(1, args.count));
    return args.language === "en" ? capitalize(subject) : subject;
  }
  if (args.offer === "coaching" || args.offer === "general") {
    const subject = OFFER_COPY[args.language][args.offer].subject(name);
    return args.language === "en" ? capitalize(subject) : subject;
  }
  return args.language === "en" ? capitalize(COPY.en.subject(name, args.count)) : COPY.ko.subject(name);
}

/** A coaching mail's lead sentence from what the writer read they are working on ("이력서 정리"; none: the general one). */
export function agentCoachingLead(language: AgentMailLanguage, focus: string | null | undefined): string {
  return OFFER_COPY[language].coaching.lead(cleanFocus(focus));
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The kind of work the teams look for, as the writer named it ("디자인 시스템"), on one line without links or markup;
 * "경험" and the like left off (the sentence says it). Empty when the writer gave none.
 */
export function cleanFocus(focus: string | null | undefined): string {
  return mailPlainText(focus, 40).replace(/\s+/g, " ").trim()
    .replace(/\s*(?:경험|경력|업무)$/, "").replace(/\s+(?:experience|work)$/i, "").trim();
}

/** The first mail's lead sentence from the writer's focus ("" when there is none: the mail goes on without it). */
export function agentLeadLine(language: AgentMailLanguage, focus: string | null | undefined): string {
  const clean = cleanFocus(focus);
  return clean ? COPY[language].lead(clean) : "";
}

/** The subject when there is none (or nothing plain was left of it). */
export function defaultAgentSubject(language: AgentMailLanguage): string {
  return agentSubject({ language, name: null, count: 2 });
}

/** A subject as plain words on one line (no links, addresses or markup: mailRules.ts mailPlainText). */
export function agentMailSubject(value: string | null | undefined, language: AgentMailLanguage): string {
  return mailPlainText(value, 120).replace(/\s+/g, " ").trim() || defaultAgentSubject(language);
}

function escapeMarkdown(value: string) {
  return value.replace(/[\\`*_[\]<>#|~]/g, "\\$&");
}

/**
 * The why as the candidate reads it in a cold mail and Ops reads it on the log (and the invite page shows): the fit
 * itself, without the reviewer's caveat that production's picker often adds ("다만 …", "However …"). Not needed for
 * GTM (Shaun 11/17). A caveat word cuts only where it opens a sentence: "…맞아요, 하지만 그보다 …" inside a sentence stays.
 */
export function mailWhy(why: string): string {
  const text = why.trim();
  const cut = text.search(/[.!?。]\s+(?:다만|단,|하지만|However|But)[\s,]/);
  const head = (cut > 0 ? text.slice(0, cut + 1) : text).trim();
  // Sentences that hedge without a "다만" (확인이 필요, 차이가 있을 수, unclear, though, a stretch …) go too. A sentence
  // ends at . ! ? followed by a space, so "Node.js" or "3.5" is not an end.
  const sentences = head.split(/(?<=[.!?。])\s+/);
  const kept = sentences.filter((sentence) => !CAVEAT.test(sentence)).join(" ").trim();
  return kept.length >= 10 ? kept : head.length >= 10 ? head : text;
}

/** Hedges in a sentence ("부족" is not one: "인력이 부족한 팀이라 …" is a reason the person fits). */
const CAVEAT = new RegExp([
  "확인이 필요", "확인해 ?볼 만", "확인해 ?보시", "경험이 없다면", "없다면 ", "확인해 ?(?:봐야|보셔야)", "차이가 있을 수",
  "다를 수 있", "아쉬", "불확실", "맞지 않을 수", "낮을 수",
  "unclear", "may differ", "might not", "not sure", "needs? (?:to be )?(?:confirmed|checked)",
  "\\b(?:al)?though\\b", "rather than", "\\ban?(?: [a-z-]+)? stretch\\b", "not a direct", "less experience", "less direct(?:ly)?\\b",
].join("|"), "i");

/** One posting as a list item, as the mail shows it (postingFrame.ts postingBulletMarkdown). */
export function agentPostingLine(posting: AgentPosting): string {
  return postingBulletMarkdown(posting);
}

/** The postings as a markdown list (the composer puts it in the stored body, for the log and the closed-posting check). */
export function agentPostingList(postings: readonly AgentPosting[]): string {
  return postings.map(agentPostingLine).join("\n");
}

/** The body without a greeting at its very start ("안녕하세요, ", "안녕하세요. ", "Hi, ", "Hello! "). */
export function dropLeadingGreeting(body: string): string {
  return body.replace(/^(?:안녕하세요|안녕하십니까|hi|hello)\s*[,.!]?\s*/i, "").trim();
}

/**
 * A stored body as the mail shows it: the postings list's items keep their markdown (links taken out), every other
 * line (the writer's opening, each why) goes as plain words. Drafts written before the composer did this get it here.
 */
function plainBody(body: string): string {
  return body.split("\n").map((line) => {
    if (/^\s*- /.test(line)) return withoutLinks(line);
    if (/^\s{2,}\S/.test(line)) return `  ${mailPlainText(line, 2_000)}`;
    return mailPlainText(line, 2_000);
  }).join("\n");
}

/**
 * English leads that drafts written before 11/19 15:00 carry ("…who has owned <focus> hands-on.", "…with hands-on
 * experience in <focus>."): shown in today's words. A first mail's stored text is its lead alone.
 */
const OLD_EN_LEAD = /^A few teams are looking for someone (?:who has owned (.+) hands-on|with hands-on experience in (.+))\.$/;

/**
 * An English mail shows a company named by a job board's lowercase id ("acmedata", "bluewave") with a capital
 * ("Acmedata") when the writer gave no name of its own (postingFrame.ts withMailNames takes the writer's "AcmeData").
 */
function withCompanyCase(posting: AgentPosting): AgentPosting {
  const name = posting.mailCompany?.trim() || posting.companyName;
  if (!/^[a-z][a-z0-9.-]*(?: [a-z0-9.-]+)*$/.test(name)) return posting;
  return { ...posting, mailCompany: name.split(" ").map(capitalize).join(" ") };
}

const MAIL_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Apple SD Gothic Neo','Noto Sans KR',sans-serif";

/** The body without its postings list (the "- Company · Title" items and their indented lines). */
export function withoutPostingList(body: string): string {
  const lines = body.split("\n");
  const kept: string[] = [];
  let inItem = false;
  for (const line of lines) {
    if (/^\s*- /.test(line)) { inItem = true; continue; }
    if (inItem && /^\s{2,}\S/.test(line)) continue;
    inItem = false;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Lines of one paragraph, each on its own line: the mail's paragraphs keep their line breaks (white-space: pre-line),
 * so a plain line break shows as one, in the HTML and the text part alike (a markdown hard break would show two).
 */
const paragraph = (...parts: string[]) => parts.filter(Boolean).join("\n");

/**
 * The #5 first mail in its one form (Shaun 11/18): greeting and who writes; the lead sentence (the stored body, without
 * its list) and why these teams; the postings as a plain bulleted list; where their details are and one plain link; the
 * ask; thanks, the sign-off and the opt-out line. The count words follow the postings shown (one that closed since is
 * not counted). Only the link and the opt-out line are links: the subject, the name and the stored body go as plain
 * words (the body's postings list is shown from the postings). The follow-up is fixed copy (followup.ts).
 */
export function renderAgentMail(input: {
  language: AgentMailLanguage; subject: string; body: string; name: string | null; harperUrl: string;
  postings: readonly AgentPosting[]; senderName: string; senderEmail: string; unsubscribeUrl?: string | null;
  /** The offer (agent/channels.ts; none: a posting mail) and a general mail's events (events first: they asked for them). */
  offer?: AgentOffer; events?: readonly AgentOfferEvent[]; eventsFirst?: boolean;
  /** A job-page request's mail (method 'request'): the request copy around the same postings. */
  request?: AgentRequestMail | null;
  /** An external posting's mail in a test's arm (agent/experiments.ts postingMailArms): its copy and how it lists. */
  copy?: AgentCopyArm; form?: AgentFormArm;
  /**
   * An external posting's first mail's picks (F, agent/copySlots.ts firstMailPicks): its subject, frame sentences and
   * HTML shape. None: the one form (all ①, plain since 12/15), as the Ops preview and every other mail.
   */
  slots?: FirstMailPicks | null;
  /**
   * A seed-only experiment's leave-outs (agent/seedChecks.ts SEED_ARMS, Shaun 12/15), with `slots` only: no posting
   * list, or no links at all (then a reply ask instead of the link line and the ask). Real mail never sets it.
   */
  seedArm?: { postings: boolean; link: boolean } | null;
}): { subject: string; html: string; text: string } {
  const copy = COPY[input.language];
  const sender = input.senderName.trim();
  const name = greetingName(input.language, input.name);
  const postings = input.language === "en" ? input.postings.map(withCompanyCase) : input.postings;
  const count = postings.length;
  const subject = agentMailSubject(input.subject, input.language);
  // The stored body: the lead sentence, then the postings list, shown below from the postings.
  const stored = escapeMarkdown(dropLeadingGreeting(withoutPostingList(plainBody(input.body)))).replace(/\n+/g, " ").trim();
  const written = input.language === "en" ? stored.replace(OLD_EN_LEAD, (_all, owned?: string, experience?: string) => COPY.en.lead(owned ?? experience ?? "")) : stored;
  const close = [
    escapeMarkdown(copy.thanks), paragraph(...copy.signOff(sender).map(escapeMarkdown)), gtmOptOutMarkdown(input.language, input.unsubscribeUrl),
  ];
  if (input.offer === "coaching") {
    const coaching = OFFER_COPY[input.language].coaching;
    const markdown = [
      paragraph(escapeMarkdown(copy.greeting(name)), sender ? escapeMarkdown(coaching.intro(sender)) : ""),
      written || escapeMarkdown(coaching.lead("")),
      paragraph(...coaching.offer.map(escapeMarkdown)),
      `[${escapeMarkdown(coaching.open)}](${input.harperUrl})`,
      paragraph(...coaching.ask.map(escapeMarkdown)),
      ...close,
    ].filter(Boolean).join("\n\n");
    return { subject, ...agentMailHtml(markdown) };
  }
  if (input.offer === "general") {
    const general = OFFER_COPY[input.language].general;
    const postingBlock = count ? [escapeMarkdown(general.postings), postings.map(postingBulletMarkdown).join("\n\n")].join("\n\n") : "";
    const events = input.events ?? [];
    const eventBlock = events.length
      ? [escapeMarkdown(general.events), events.map((event) => eventBulletMarkdown(event, input.language)).join("\n\n")].join("\n\n") : "";
    const markdown = [
      paragraph(escapeMarkdown(copy.greeting(name)), sender ? escapeMarkdown(copy.intro(sender)) : ""),
      escapeMarkdown(general.lead(name)),
      ...(input.eventsFirst ? [eventBlock, postingBlock] : [postingBlock, eventBlock]),
      escapeMarkdown(general.join),
      paragraph(escapeMarkdown(general.gathered), `[${escapeMarkdown(general.open)}](${input.harperUrl})`),
      paragraph(...copy.ask.map(escapeMarkdown)),
      ...close,
    ].filter(Boolean).join("\n\n");
    return { subject, ...agentMailHtml(markdown) };
  }
  if (input.request) {
    const request = REQUEST_COPY[input.language];
    const seed = input.request.seed;
    const material = input.request.material;
    const ko = input.language === "ko";
    const seedKo = [seed.company, seed.title].map((part) => mailPlainText(part, 120)).filter(Boolean).join(" · ");
    const seedEn = { company: mailPlainText(seed.company, 120), title: mailPlainText(seed.title, 160) };
    const opening = ko
      ? [input.request.lateDay ? REQUEST_COPY.ko.late(input.request.lateDay, seedKo) : REQUEST_COPY.ko.asked(seedKo),
        REQUEST_COPY.ko.picked(material, count)].join(" ")
      : input.request.lateDay
        ? `${REQUEST_COPY.en.late(input.request.lateDay, seedEn)} ${REQUEST_COPY.en.pickedAfterLate(material, count)}`
        : `${REQUEST_COPY.en.asked(seedEn)}, ${REQUEST_COPY.en.picked(material, count)}`;
    const markdown = [
      paragraph(escapeMarkdown(copy.greeting(name)), sender ? escapeMarkdown(copy.intro(sender)) : ""),
      escapeMarkdown(opening),
      postings.map(postingBulletMarkdown).join("\n\n"),
      paragraph(escapeMarkdown(copy.gathered(count)), `[${escapeMarkdown(copy.open(count))}](${input.harperUrl})`),
      paragraph(escapeMarkdown(request.join), escapeMarkdown(request.ask)),
      escapeMarkdown(copy.thanks),
      paragraph(...copy.signOff(sender).map(escapeMarkdown)),
      request.optOut(input.unsubscribeUrl),
    ].filter(Boolean).join("\n\n");
    return { subject, ...agentMailHtml(markdown) };
  }
  if (input.slots) return slottedPostingMail(input, input.slots, { subject, name, postings, sender });
  const opening = [written, copy.why(name, count, Boolean(written))].filter(Boolean).join(" ");
  const b = input.copy === "b";
  const intro = b ? COPY_B[input.language].intro(sender) : copy.intro(sender);
  const markdown = [
    paragraph(escapeMarkdown(copy.greeting(name)), sender ? escapeMarkdown(intro) : ""),
    opening,
    // A loose list (a blank line between items), so each item's two lines show as two lines with space between items.
    postingsMarkdown(postings, input.language, input.form),
    b ? escapeMarkdown(COPY_B[input.language].join) : "",
    paragraph(escapeMarkdown(copy.gathered(count)), `[${escapeMarkdown(copy.open(count))}](${input.harperUrl})`),
    paragraph(...copy.ask.map(escapeMarkdown)),
    escapeMarkdown(copy.thanks),
    paragraph(...copy.signOff(sender).map(escapeMarkdown)),
    gtmOptOutMarkdown(input.language, input.unsubscribeUrl),
  ].filter(Boolean).join("\n\n");
  return { subject, ...agentMailHtml(markdown) };
}

/** The one form's subjects for a name (any count of postings): a stored subject in one of them takes the pick's. */
function oneFormSubjects(language: AgentMailLanguage, name: string | null): Set<string> {
  return new Set([1, 2, 3, 4, 5].map((count) => agentMailSubject(agentSubject({ language, name, count }), language)));
}

/** A seed-only "no links" mail's ask (agent/seedChecks.ts no_links): reply, and the picked teams follow by mail. */
export const SEED_REPLY_ASK: Record<AgentMailLanguage, string> = {
  ko: "관심 있으시면 이 메일에 답장 주세요. 골라 둔 팀들을 정리해서 보내 드릴게요.",
  en: "If you're interested, just reply to this email and I'll send you the teams I picked.",
};

/**
 * An external posting's first mail in its picks (F, agent/copySlots.ts): the one form's layout, with the picked
 * subject (only where the stored subject is the one form's: a subject Ops wrote stays), intro, lead (only where the
 * stored lead is the one form's: a lead the writer wrote stays), reason, link line, ask and closing, in the picked HTML
 * shape. Greeting, postings, thanks, signature and opt-out as in the one form.
 */
function slottedPostingMail(
  input: Parameters<typeof renderAgentMail>[0], picks: FirstMailPicks,
  facts: { subject: string; name: string | null; postings: readonly AgentPosting[]; sender: string },
): { subject: string; html: string; text: string } {
  const { language } = input;
  const copy = COPY[language];
  const slots = COPY_SLOT_TEXT[language];
  const { name, postings, sender } = facts;
  const count = postings.length;
  const subjectName = greetingName(language, input.name);
  const pickedSubject = slotOption(slots.subject, picks.subject)(subjectName, Math.max(1, count));
  const subject = oneFormSubjects(language, input.name).has(facts.subject)
    ? agentMailSubject(language === "en" ? capitalize(pickedSubject) : pickedSubject, language) : facts.subject;
  // The stored lead (the composer's ①, or the writer's own sentence, kept as written).
  const plain = dropLeadingGreeting(withoutPostingList(plainBody(input.body))).replace(/\n+/g, " ").trim();
  const focus = plain ? leadFocus(language, plain) : null;
  const lead = focus ? escapeMarkdown(slotOption(slots.lead, picks.lead)(focus)) : escapeMarkdown(plain);
  const why = slotOption(slots.why, picks.why)(name, count, Boolean(lead));
  const link = slotOption(slots.link, picks.link);
  const arm = input.seedArm ?? { postings: true, link: true };
  const markdown = [
    paragraph(escapeMarkdown(copy.greeting(name)), sender ? escapeMarkdown(slotOption(slots.intro, picks.intro)(sender)) : ""),
    [lead, escapeMarkdown(why)].filter(Boolean).join(" "),
    arm.postings ? postings.map(postingBulletMarkdown).join("\n\n") : "",
    arm.link
      ? paragraph(escapeMarkdown(link.gathered(count)), `[${escapeMarkdown(link.open(count))}](${input.harperUrl})`)
      : escapeMarkdown(SEED_REPLY_ASK[language]),
    paragraph(arm.link ? escapeMarkdown(slotOption(slots.ask, picks.ask)) : "", escapeMarkdown(slotOption(slots.close, picks.close))),
    escapeMarkdown(copy.thanks),
    paragraph(...copy.signOff(sender).map(escapeMarkdown)),
    gtmOptOutMarkdown(language, input.unsubscribeUrl),
  ].filter(Boolean).join("\n\n");
  return { subject, ...agentMailHtml(markdown, { shape: picks.shape }) };
}

/** One event as a list item: "- Title · day · place (or online)", why it fits under it. Plain words, no links. */
export function eventBulletMarkdown(event: AgentOfferEvent, language: AgentMailLanguage): string {
  const place = event.online ? OFFER_COPY[language].online : mailPlainText(event.place, 60);
  const head = [mailPlainText(event.title, 120), eventDay(event.startsAt, language), place].filter(Boolean).map(escapeMarkdown).join(" · ");
  const why = mailPlainText(event.why, 200);
  return why ? `- ${head}\n  ${escapeMarkdown(why)}` : `- ${head}`;
}

/**
 * A #5 mail's markdown as HTML and as text. `plain` (the default since 12/15, Shaun): the words and links with no styles,
 * fonts or layout, as a mail written in Gmail is; every first mail, follow-up and offer goes so (seed checks 12/14–12/15:
 * the styled layout put personal-Gmail seeds in spam, plain did not). `styled`: Harper's mail layout, only when asked.
 */
export function agentMailHtml(markdown: string, options: { shape?: CopyShape } = {}): { html: string; text: string } {
  const rendered = renderReplyEmail(markdown, { audience: "talent" });
  // The same sans font as the 후보자 링크 mail (Shaun 11/17: keep this font), whatever the reader's default is.
  const html = rendered.html
    .replace('data-harper-email-body-container="true" style="', `data-harper-email-body-container="true" style="font-family:${MAIL_FONT};`)
    // A list of one posting is a tight list (no <p> inside): its item keeps the line break between head and summary too.
    .replace(/<li style="margin:4px 0">(?!\s*<p)/g, '<li style="margin:4px 0;white-space:pre-line">');
  return { html: (options.shape ?? "plain") === "plain" ? plainMailHtml(html) : html, text: rendered.text };
}

/**
 * The styled mail's body as a mail written in Gmail is: one <div dir="ltr">, paragraphs and list items with their line
 * breaks as <br>, links and emphasis kept; no <style>, style, class or data attributes, no layout wrapper.
 */
export function plainMailHtml(styled: string): string {
  const open = styled.search(/<div data-harper-email-body-content="true"[^>]*>/);
  const start = open >= 0 ? styled.indexOf(">", open) + 1 : 0;
  const end = styled.lastIndexOf("</div></div>");
  const body = styled.slice(start, end > start ? end : undefined)
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/\s(?:style|class|data-[\w-]+)="[^"]*"/g, "")
    // A list item's paragraph is its own text (a mail written in Gmail has no <p> inside <li>).
    .replace(/<li>\s*<p>([\s\S]*?)<\/p>\s*<\/li>/g, "<li>$1</li>")
    // Line breaks inside a paragraph or an item, which the styled mail shows with white-space: pre-line.
    .replace(/<(p|li)>([\s\S]*?)<\/\1>/g, (_all, tag: string, inner: string) => `<${tag}>${inner.trim().replace(/\n/g, "<br>")}</${tag}>`)
    .trim();
  return `<div dir="ltr">${body}</div>`;
}

/**
 * What the follow-up (followup.ts) shares with the first mail, so both read the same: the greeting and its name, the
 * count words, the link's label and the "gathered" line, thanks and the sign-off.
 */
export {
  OFFER_COPY as AGENT_OFFER_COPY,
  COPY as AGENT_MAIL_COPY, KO_COUNT as AGENT_KO_COUNT, EN_COUNT as AGENT_EN_COUNT, escapeMarkdown, greetingName as agentGreetingName,
  withCompanyCase as agentCompanyCase,
};
