/**
 * #5 non-customer company mail (design 5장 "회사 쪽 흐름", Shaun 11/20, 11/21 16:50-17:04): when a candidate Ashley
 * talks to agrees that their question or interest goes to an outside posting's company with a short nameless summary
 * (InterestSignal.summaryConsent, agent/conversation.ts), Ashley writes to that company's hiring address with that
 * candidate, their question and at most 2 strong Harper members, all nameless (agent/companyMailCopy.ts has the words).
 * Ashley's reply to that candidate waits for this mail (ashleyAgent.ts), so "I asked them" is true when she says it; the
 * mail is sent from her tick as soon as she reads the agreement (runCompanyMails focus, Shaun 12/7), and the send tick's
 * pass below is the backstop.
 *
 * When a posting's mail goes (runCompanyMailsWith, in the send window on the send tick, after the candidate first mails
 * and follow-ups, within its mailbox's daily max, Shaun 12/2; the agreements are looked at each half hour or sooner when
 * one is new: run.server.ts interestMailsThisTick):
 *   - an outside posting (not a Harper customer's), still open, company mails not stopped (a spam
 *     complaint on any company mail stops them all: agent/companyMail.server.ts companyMailsStopped);
 *   - at least 1 candidate who agreed and whom no earlier mail of the posting carried, and an address (the posting's
 *     own hiring address first, else the paid lookup's: companyAddressStep). A candidate who did not agree is only a
 *     number in the mail, and their question never goes (Shaun 11/21 17:04);
 *   - one mail per company per Korea-time day (signals of one day go in one mail); no other per-company limit;
 *   - after the first mail, again only when a new candidate agreed (S3, same thread; members only in the first);
 *     a thread a human answered gets nothing; a thread the company answered gets an Ashley-written mail
 *     (writeWithHistory) instead of the fixed S3, or goes to a human;
 *   - a thread whose company did not answer its asks gets one nudge, once ever, under the same rules
 *     (runCompanyNudges, Shaun 12/10; agent/askFollowup.ts has when, and the candidates' notices).
 * The members the mail shows are the only ones stored (gtm_mails.talent_ids): if the company signs up, those go into
 * its "연결을 요청할 후보" (companyInvite.server.ts).
 * Company sourcing (Shaun 11/23 17:13, runSourcedMails, after the interest mails): a hiring post of someone at the
 * company (gtm_agent_people giver_kind hiring_leader) gets an S0 about the members who fit its opening, to the address
 * they wrote or the lookup found for them, within the company_post channel's daily max; its thread's S3s count there too
 * (gtm_mails.company_mail.channel = company_post). agent/companySourcing.ts has its pure parts and the skip reasons.
 * The I/O is injected (CompanyMailIo), so the rules are tested with fakes. Pure.
 */
import { cardLeaks, identifyingTokens, isSameOrg, normalizeOrgName } from "../cardPrivacy";
import { isPersonalMailAddress, mailDomain } from "../personalMail";
import { extractEmails } from "../shared";
import type { InterestSignal } from "./conversation";
import { LOOKUP_REASON_LABEL, lookupSourceProblem, type EmailLookupFound } from "./emailLookup";
import { companyKey, detectLanguage } from "./match";
import { onPage, pageForm } from "./mailRules";
import {
  candidateLine1, renderCompanyMail, renderCompanyNudge, renderWrittenCompanyMail, type CompanyCandidateLine, type CompanyMailLanguage,
  type CompanyMailVariant,
} from "./companyMailCopy";
import { NUDGES_A_DAY, NUDGES_PER_TICK, type ThreadNudge } from "./askFollowup";
import type { AgentPosting } from "./types";
import {
  SOURCING_SKIP, greetingName, mailedWithin, sourcedPostingText, titleFromSearchGroup, websiteDomain,
  type RecentCompanyMail, type SourcedOpening, type SourcingLead, type SourcingSkipReason,
} from "./companySourcing";

/** Interest older than this no longer starts a company mail (it still counts in a later mail's N). */
export const COMPANY_SIGNAL_DAYS = 30;
/** Agreed candidates' bullets in one mail at most; the rest are a number. */
export const COMPANY_LINES_MAX = 3;
/** Harper members one first mail shows (Shaun 11/21 16:50): the only ones stored and evaluated if the company joins. */
export const COMPANY_MEMBER_LINES_MAX = 2;
/** Strong members searched per posting (the mail shows the first COMPANY_MEMBER_LINES_MAX whose lines pass). */
export const COMPANY_MEMBERS_MAX = 20;
/** A posting's member count is redone after this, or when a new signal came after it. */
export const COMPANY_MEMBERS_RECOUNT_MS = 24 * 60 * 60_000;
/** Company mails one tick sends at most. */
export const COMPANY_MAILS_PER_TICK = 3;
/**
 * A posting whose Harper member search has not run (no search left or no time for one this tick, or it failed) waits
 * this long after its newest interest, then its mail goes without members: a search never holds an agreed question.
 */
export const COMPANY_MEMBERS_WAIT_MS = 60 * 60_000;

/** The red line on /ops (the run's problem) and the Slack alert while company mails are stopped. */
export const COMPANY_MAILS_STOPPED =
  "회사 메일에 스팸 신고가 들어와 회사 메일을 모두 멈췄어요 (후보 메일은 그대로예요). 확인한 뒤 에이전트를 껐다 켜면 다시 보내요";

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------------------------------------------
// Signals → postings

/** A posting URL as one key (the mail snapshot's URL, compared without case, spaces or a trailing slash). */
export function postingKey(url: string | null | undefined): string {
  return String(url ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

/**
 * The interested candidates of each posting since `since`: one signal per person (their latest), keeping the latest
 * question any of their signals carried (a later "thanks" carries none) and the latest consent.
 */
export function interestByPosting(signals: readonly InterestSignal[], since: string): Map<string, InterestSignal[]> {
  const byPosting = new Map<string, Map<string, InterestSignal>>();
  const ordered = [...signals].filter((signal) => signal.postingUrl && signal.at >= since).sort((a, b) => a.at.localeCompare(b.at));
  for (const signal of ordered) {
    const key = postingKey(signal.postingUrl);
    const people = byPosting.get(key) ?? new Map<string, InterestSignal>();
    const earlier = people.get(signal.personId);
    people.set(signal.personId, { ...signal, question: signal.question?.trim() || earlier?.question || null });
    byPosting.set(key, people);
  }
  return new Map([...byPosting].map(([key, people]) => [key, [...people.values()].sort((a, b) => a.at.localeCompare(b.at))]));
}

// ---------------------------------------------------------------------------------------------------------------
// The company's address

/** Addresses that never take a hiring mail (support, privacy, accommodation requests …). */
const NOT_HIRING = new Set([
  "noreply", "no-reply", "donotreply", "do-not-reply", "mailer-daemon", "postmaster", "abuse", "privacy", "legal",
  "security", "support", "help", "helpdesk", "sales", "billing", "invoices", "press", "media", "pr", "marketing",
  "accommodation", "accommodations", "accessibility", "disability", "eeo", "eeoc", "benefits", "payroll", "ir",
  "investors", "webmaster", "admin", "dpo", "gdpr", "dataprotection", "unsubscribe", "feedback", "partnerships",
  "partners", "bizdev", "compliance", "ethics", "whistleblower", "info-privacy",
]);
/** The first word of a hiring mailbox's name (jobs@, careers@, talent.acquisition@, recruiting-kr@ …). */
const HIRING_WORDS = new Set([
  "job", "jobs", "career", "careers", "recruit", "recruiting", "recruitment", "recruiter", "recruiters", "talent",
  "talentacquisition", "ta", "hiring", "hire", "hr", "people", "apply", "application", "applications", "join", "joinus",
  "resume", "resumes", "cv", "workwithus", "chaeyong",
]);
/** Job boards and applicant-tracking systems: an address there is not the company's. */
const ATS_DOMAINS = [
  "greenhouse.io", "ashbyhq.com", "lever.co", "myworkdayjobs.com", "workday.com", "smartrecruiters.com", "workable.com",
  "recruitee.com", "bamboohr.com", "teamtailor.com", "breezy.hr", "jobvite.com", "icims.com", "linkedin.com",
  "indeed.com", "wanted.co.kr", "rocketpunch.com", "saramin.co.kr", "jobkorea.co.kr", "remember.co.kr", "matchharper.com",
];
/** Words right before an address that make it the posting's hiring contact ("send your resume to …", "지원: …"). */
const HIRING_CONTEXT = /(apply|application|resume|résumé|\bcv\b|portfolio|recruit|hiring|interested candidates|questions about (?:this|the) (?:role|position)|지원|이력서|채용|포트폴리오|문의)[^@\n]{0,80}$/i;

const onDomain = (domain: string, parent: string) => domain === parent || domain.endsWith(`.${parent}`);
const localWords = (email: string) => email.split("@")[0].toLowerCase().replace(/\+.*$/, "").split(/[._-]+/).filter(Boolean);

function isHiringMailbox(email: string): boolean {
  const words = localWords(email);
  return HIRING_WORDS.has(words[0] ?? "") || HIRING_WORDS.has(words.join(""));
}

function notHiringMailbox(email: string): boolean {
  const words = localWords(email);
  return NOT_HIRING.has(words.join("")) || NOT_HIRING.has(words.join("-")) || NOT_HIRING.has(words[0] ?? "");
}

function sameCompanyDomain(email: string, companyDomain: string | null): boolean {
  const domain = mailDomain(email);
  return Boolean(companyDomain && domain && (onDomain(domain, companyDomain) || onDomain(companyDomain, domain)));
}

/**
 * The hiring address a posting's own text gives (most outside postings, on Ashby, Greenhouse or Workday, give none):
 * a hiring mailbox (jobs@, careers@, recruiting@ …) first, on the company's own domain before any other; else an
 * address written right after hiring words ("send your resume to …", "지원 …"). Never a job board's or an ATS's, never
 * support/privacy/accommodation mailboxes, and a personal mailbox only when the text says to apply there. Null: none.
 */
export function hiringEmailFromText(text: string | null | undefined, companyDomain: string | null = null): string | null {
  const page = pageForm(text);
  const found = extractEmails(page).filter((email) => !notHiringMailbox(email) && !ATS_DOMAINS.some((domain) => onDomain(mailDomain(email), domain)));
  if (!found.length) return null;
  const inContext = (email: string) => {
    const at = page.indexOf(email);
    return at >= 0 && HIRING_CONTEXT.test(page.slice(Math.max(0, at - 120), at));
  };
  const ranked = found
    .map((email) => {
      const hiring = isHiringMailbox(email);
      const context = inContext(email);
      const personal = isPersonalMailAddress(email);
      if (personal && !context) return null;
      if (!hiring && !context) return null;
      const rank = (hiring ? 0 : 2) + (sameCompanyDomain(email, companyDomain) ? 0 : 1) + (personal ? 2 : 0);
      return { email, rank };
    })
    .filter((item): item is { email: string; rank: number } => Boolean(item))
    .sort((a, b) => a.rank - b.rank);
  return ranked[0]?.email ?? null;
}

/** A posting's paid hiring-contact lookup, as stored (gtm_agent_company_postings.contact_lookup). */
export type CompanyContactLookup = {
  runId: string | null;
  startedAt: string;
  state: "running" | "done";
  finishedAt?: string | null;
  costUsd?: number;
  reservedUsd?: number;
  reason?: string | null;
};

/** Where a posting's mail would go: an address, a lookup to start or wait for, or none (with why). */
export type CompanyAddressStep =
  | { kind: "address"; email: string; source: "posting" | "lookup" }
  | { kind: "start_lookup" }
  | { kind: "waiting"; reason: string }
  | { kind: "none"; reason: string };

/** The address wait when today's money allows no paid lookup (companyAddressStep). */
export const LOOKUP_NOT_TODAY = "오늘 비용 한도라 주소 찾기를 내일 해요";

/**
 * Address priority (Shaun 11/20 21:31): the posting's own hiring address first (free, and the channel the company
 * published), else the paid lookup's verified address for the company's recruiter or the role's hiring manager; one
 * recipient. A lookup runs once per posting; one that found nothing usable leaves the posting without a mail.
 */
export function companyAddressStep(args: {
  postingText: string | null; companyDomain: string | null;
  contact: { email: string | null; lookup: CompanyContactLookup | null } | null;
  /** Today's money allows a lookup (agent/spend.ts). */
  mayLookup: boolean;
}): CompanyAddressStep {
  const posting = hiringEmailFromText(args.postingText, args.companyDomain);
  if (posting) return { kind: "address", email: posting, source: "posting" };
  if (args.contact?.email) return { kind: "address", email: args.contact.email, source: "lookup" };
  const lookup = args.contact?.lookup ?? null;
  if (lookup?.state === "running") return { kind: "waiting", reason: "채용 담당자 주소를 찾는 중이에요" };
  if (lookup?.state === "done") {
    const why = contactReasonLabel(lookup.reason);
    return { kind: "none", reason: `채용 담당자 주소를 찾지 못했어요${why ? ` (${why})` : ""}` };
  }
  return args.mayLookup ? { kind: "start_lookup" } : { kind: "waiting", reason: LOOKUP_NOT_TODAY };
}

/** Plain Korean for why a hiring-contact lookup gave no address (the timeline note). */
const CONTACT_REASON_LABEL: Record<string, string> = {
  ...LOOKUP_REASON_LABEL,
  generic: "고객지원·개인정보 같은 채용 외 주소나 채용 사이트 주소만 찾았어요",
  personal: "개인 메일 주소만 찾았어요",
  other_domain: "회사 도메인이 아닌 주소예요",
};

export function contactReasonLabel(reason: string | null | undefined): string {
  return reason ? CONTACT_REASON_LABEL[reason] ?? reason : "";
}

/** The paid lookup's instruction (the Exa Agent run of agent/emailLookup.server.ts, with the company's question). */
export const COMPANY_CONTACT_SYSTEM_PROMPT = [
  "Find one work email address to reach the people who hire for one job posting at one company: the company's published hiring mailbox (jobs@, careers@, recruiting@), a recruiter or talent acquisition partner at that company, or the hiring manager for the role.",
  "Return an email only if a public page shows it as belonging to that company (its own site, a job post, a team or contact page, or the person's own professional page naming the company).",
  "Prefer the company's published hiring mailbox, then a recruiter, then the hiring manager. When the question names the person who posted the opening, prefer that person's own work address at the company, then the company's hiring mailbox, then a recruiter.",
  "Never return a personal mailbox (Gmail, Naver, Outlook and the like), a support, privacy, sales or no-reply address, or an address on a job board or applicant-tracking system.",
  "Never invent or pattern-guess an address. source_url must be the page where the address appears. If not found, return email null and email_kind none.",
].join(" ");

/** The company lookup's structured output: the same fields as the person lookup (agent/emailLookup.ts parseLookupOutput). */
export const COMPANY_CONTACT_SCHEMA = {
  type: "object",
  properties: {
    email: {
      type: ["string", "null"], format: "email",
      description: "A work email of the company's hiring mailbox, a recruiter there, or the role's hiring manager; null when no public page shows one.",
    },
    email_kind: { type: "string", enum: ["work", "personal", "unknown", "none"] },
    source_url: { type: ["string", "null"], description: "The page where the address appears and shows it belongs to that company." },
    same_person_basis: { type: "string", description: "Who the address belongs to and what on the page ties it to the company." },
  },
  required: ["email", "email_kind", "source_url", "same_person_basis"],
} as const;

/** Company sourcing (Shaun 11/23): the person who posted the opening, whose own work address is looked for first. */
export type CompanyContactPoster = { name: string; title: string | null; profileUrl: string | null };

export type CompanyContactQueryInput = {
  companyName: string; title: string; postingUrl: string; companyDomain: string | null; location: string | null;
  poster?: CompanyContactPoster | null;
};

/** The lookup's question for one posting (with its poster, a sourced post's: their own work address first). */
export function companyContactQuery(posting: CompanyContactQueryInput): string {
  const poster = posting.poster?.name.trim() ? posting.poster : null;
  return [
    `Company: ${posting.companyName}`,
    posting.companyDomain ? `Company website: ${posting.companyDomain}` : null,
    `Job posting: ${posting.title}${posting.location ? ` (${posting.location})` : ""}`,
    `Posting URL: ${posting.postingUrl}`,
    poster
      ? `Who: ${poster.name}${poster.title ? ` (${poster.title})` : ""}, who posted this opening${poster.profileUrl ? ` (profile: ${poster.profileUrl})` : ""}: their own work email at ${posting.companyName} first; else the company's hiring mailbox or a recruiter at the company.`
      : "Who: the company's hiring mailbox, a recruiter at the company, or the hiring manager for this role.",
  ].filter(Boolean).join("\n");
}

/**
 * Whether a lookup's address could pass companyContactProblem's domain check: the company's domain is known, or its
 * name has at least 3 Latin letters or digits for a domain named after it. Otherwise no address can be confirmed, so
 * no lookup is paid for.
 */
export function lookupCanConfirm(company: { companyName: string; companyDomain: string | null }): boolean {
  return Boolean(company.companyDomain) || companyKey(company.companyName).replace(/[^a-z0-9]/g, "").length >= 3;
}

/**
 * An address the poster wrote in their own post, when it may take the mail: not a job board's or an ATS's, not a
 * support, privacy or no-reply mailbox. Null otherwise.
 */
export function usablePostAddress(email: string | null | undefined): string | null {
  const value = String(email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return null;
  if (notHiringMailbox(value) || ATS_DOMAINS.some((domain) => onDomain(mailDomain(value), domain))) return null;
  return value;
}

/**
 * Whether the lookup's address may take the company mail (null: yes, else why not): on its source page, not a job
 * board's, a vendor's or GitHub's, not a personal mailbox or a support/privacy/no-reply one, and on the company's
 * domain (when the company's site is known) or a domain named after the company.
 */
export function companyContactProblem(
  found: Pick<EmailLookupFound, "email" | "sourceUrl">, pageText: string | null,
  company: { companyName: string; companyDomain: string | null },
): string | null {
  const source = lookupSourceProblem(found);
  if (source) return source;
  const email = String(found.email);
  if (notHiringMailbox(email) || ATS_DOMAINS.some((domain) => onDomain(mailDomain(email), domain))) return "generic";
  if (isPersonalMailAddress(email)) return "personal";
  if (!pageText) return "page_unreadable";
  if (!onPage(pageForm(pageText), email)) return "not_on_page";
  if (company.companyDomain) return sameCompanyDomain(email, company.companyDomain) ? null : "other_domain";
  const name = companyKey(company.companyName).replace(/[^a-z0-9]/g, "");
  const label = mailDomain(email).split(".")[0]?.replace(/[^a-z0-9]/g, "") ?? "";
  return name.length >= 3 && label.length >= 3 && (label.includes(name) || name.includes(label)) ? null : "other_domain";
}

// ---------------------------------------------------------------------------------------------------------------
// The send rule

/** At least one candidate who agreed and no earlier mail carried, and an address. */
export function meetsCompanySendRule(args: { agreed: number; hasAddress: boolean }): boolean {
  return args.agreed >= 1 && args.hasAddress;
}

/**
 * The candidates earlier company mails of a posting carried (their line and question, with their agreement): never
 * carried again. Mails from before 11/21 have no askedPersonIds: everyone they counted.
 */
export function askedPersonIds(previous: readonly CompanyMailRecord[]): Set<string> {
  return new Set(previous.flatMap((mail) => mail.facts?.askedPersonIds ?? mail.facts?.interestedPersonIds ?? []));
}

/** One earlier company mail of a posting (gtm_mails, campaign agent, audience company, sending or sent), oldest first. */
export type CompanyMailRecord = {
  id: string;
  toEmail: string;
  subject: string;
  createdAt: string;
  /** RFC Message-ID without <> ('' when the provider gave none; null while not read back yet). */
  rfcMessageId: string | null;
  facts: CompanyMailFacts | null;
};

/** What a company mail showed and counted (gtm_mails.company_mail). */
export type CompanyMailFacts = {
  /** "nudge": the thread's one follow-up when the company did not answer (askFollowup.ts, runCompanyNudges). */
  variant: CompanyMailVariant | "written" | "nudge";
  /** {N}: interested external + Harper members counted. */
  visible: number;
  previousVisible: number | null;
  /** Every interested candidate counted so far in this posting's thread (gtm_agent_people ids). */
  interestedPersonIds: string[];
  /** The ones this mail added. */
  newPersonIds: string[];
  /** The agreed candidates this mail carried (their line, their question): what "Ashley asked the company" means. */
  askedPersonIds?: string[];
  /** The Harper members the mail showed (talent ids; gtm_mails.talent_ids too: evaluated if the company joins). */
  memberIds: string[];
  /** The bullets the mail showed (nameless). */
  lines: Array<{ kind: "interested" | "member"; id: string; line1: string; line2: string | null }>;
  /** The consented interested candidates' summaries so far in the thread: the landing's "직접 관심" cards. */
  interestedCards: Array<{ personId: string; line1: string; line2: string | null }>;
  /** The thread's first company mail (null on the first). */
  threadRootId: string | null;
  /** In-Reply-To / References of a mail in the thread (a stuck send is retried with the same request). */
  headers: Record<string, string> | null;
  contactSource: "posting" | "lookup" | "thread";
  /**
   * "company_post": a company sourcing mail (S0) or a mail in its thread (S3), counted against that channel's daily
   * max (agent/channels.ts) and its brake (companyMail.server.ts companySourcingDeliveryStats). Absent on the interest
   * mails' threads.
   */
  channel?: "company_post";
  /** The hiring_leader row (gtm_agent_people id) the sourced thread began with; the S0's agent_person_id too. */
  sourcedPersonId?: string | null;
  /** The name the thread greets (the poster's, agent/companySourcing.ts greetingName); none: the hiring team. */
  recipientName?: string | null;
  /**
   * A nudge: the thread's last other mail, the one it followed. A reply to the nudge is that mail's (replies.ts
   * threadMailIdOf), so the landing, the relays and the joined step stay that mail's (one Role per company mail).
   */
  nudgedMailId?: string;
  /** A nudge: the candidates whose ask it raised again (each is told so, askFollowup.ts). */
  nudgedPersonIds?: string[];
  /** On a thread's first mail: its asks' follow-up notices (askFollowup.ts AskMarks, by "<personId>:<step>"). */
  askFollowup?: Record<string, unknown>;
};

/**
 * A company mail's posting as the one posting its thread is about: gtm_mails.posting is the snapshot the mail went with
 * (companyMail.server.ts sendCompanyMail), and gtm_mails.postings, the candidate mails' list, is null on company mails.
 */
export function companyMailPostings(row: {
  audience?: string | null;
  posting?: { title?: string | null; companyName?: string | null; location?: string | null; url?: string | null } | null;
  posting_url?: string | null;
  company_name?: string | null;
}): AgentPosting[] {
  const title = row.posting?.title?.trim();
  if (row.audience !== "company" || !title) return [];
  return [{
    kind: "external", roleId: null, url: row.posting_url?.trim() || row.posting?.url?.trim() || null,
    companyName: row.posting?.companyName?.trim() || row.company_name?.trim() || "", title,
    location: row.posting?.location?.trim() || null, why: "",
  }];
}

export type CompanyMailStep =
  | { action: "skip"; reason: string; note: boolean }
  | { action: "first"; interested: InterestSignal[] }
  | { action: "followup"; interested: InterestSignal[]; thread: CompanyMailRecord[] };

/**
 * What a posting's signals call for: a first mail, a mail in the thread for new interested candidates (S3), or
 * nothing (closed, not an outside posting, nobody new since the last company mail).
 */
export function companyMailStep(args: {
  posting: { open: boolean; outside: boolean; customer: boolean };
  interested: readonly InterestSignal[];
  previous: readonly CompanyMailRecord[];
}): CompanyMailStep {
  if (!args.posting.outside || args.posting.customer) return { action: "skip", reason: "고객사·Harper 공고는 회사 메일을 보내지 않아요", note: false };
  if (!args.posting.open) return { action: "skip", reason: "공고가 닫혀 회사 메일을 보내지 않아요", note: true };
  if (!args.interested.length) return { action: "skip", reason: "관심 보인 후보가 없어요", note: false };
  if (!args.previous.length) return { action: "first", interested: [...args.interested] };
  const asked = askedPersonIds(args.previous);
  const fresh = args.interested.filter((signal) => !asked.has(signal.personId));
  if (!fresh.length) return { action: "skip", reason: "지난 회사 메일 뒤로 새로 동의한 후보가 없어요", note: false };
  return { action: "followup", interested: fresh, thread: [...args.previous] };
}

/**
 * Where asking a posting's company stands for one candidate: a mail carried them (when), one can go (the hiring
 * address is known), one could go once the address lookup finds it (checking: offered as "Harper will see whether it
 * can reach the company", the lookup starting once they agree; since = when that posting's lookup began, null while
 * none runs), or none can.
 */
export type CompanyAsk =
  | {
    state: "asked"; at: string;
    /** The company did not answer and the thread's nudge raised this ask again (askFollowup.ts): when it went. */
    followedUpAt?: string | null;
    /** Still no answer: the candidate was told it is left there (the closing note went): when. */
    endedAt?: string | null;
  }
  | { state: "can" } | { state: "checking"; since: string | null } | { state: "no" };

/**
 * Whether Ashley may offer a candidate "I can ask the company" (agent/companyMail.server.ts companyAsk): a mail for
 * that posting could actually go: an outside posting of a non-customer, open, company mails not stopped, an address
 * known or a lookup still possible, not an address that opted out, not a thread a human took over, and not a test
 * candidate whose mail would go to a real company.
 */

export function canAskCompanyFrom(facts: {
  posting: { open: boolean; outside: boolean; customer: boolean } | null;
  stopped: boolean;
  address: "known" | "lookup_possible" | "none";
  suppressed: boolean;
  humanOwned: boolean;
  testToRealCompany: boolean;
}): boolean {
  if (!facts.posting || !facts.posting.outside || facts.posting.customer || !facts.posting.open) return false;
  if (facts.stopped || facts.suppressed || facts.humanOwned || facts.testToRealCompany) return false;
  return facts.address !== "none";
}

// ---------------------------------------------------------------------------------------------------------------
// Candidates and their lines

/** What the agent knows about an interested external candidate (gtm_agent_people). */
export type InterestedPerson = {
  personId: string;
  name: string | null;
  headline: string | null;
  location: string | null;
  currentCompany: string | null;
  profileText: string | null;
  isTest: boolean;
  /** Asked us to stop, was turned away by Ashley, bounced, or is on the opt-out list: never pitched to a company. */
  stopped?: boolean;
};

/** A strong Harper member for the posting (agent/companyMail.server.ts strongMembers). */
export type StrongMember = {
  talentId: string;
  name: string | null;
  headline: string | null;
  location: string | null;
  years: number | null;
  experiences: Array<{ role: string | null; company: string | null; description: string | null; current: boolean }>;
  educations: Array<{ school: string | null }>;
};

/** A title without the employer: "Senior Backend Engineer at Company A | ex-B" → "Senior Backend Engineer". */
export function plainTitle(value: string | null | undefined): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  const head = text.split(/\s+(?:at|@)\s+|\s*@\s*|\s*[|·•,(]\s*|\s+[-–—]\s+/i)[0] ?? "";
  return head.trim().slice(0, 60);
}

function memberTitle(member: StrongMember): string {
  const current = member.experiences.find((row) => row.current && row.role?.trim());
  return plainTitle(current?.role ?? member.experiences.find((row) => row.role?.trim())?.role ?? member.headline);
}

/** Everything that would identify any candidate in the mail (one mail never names anyone, so all are checked together). */
export function mailTokens(people: readonly InterestedPerson[], members: readonly StrongMember[]): string[] {
  return [...new Set([
    ...people.flatMap((person) => identifyingTokens({
      name: person.name, headline: person.headline, experiences: [{ company: person.currentCompany }], educations: [],
    })),
    ...members.flatMap((member) => identifyingTokens({
      name: member.name, headline: member.headline, experiences: member.experiences, educations: member.educations,
    })),
  ])];
}

/** What in this text identifies someone (empty: safe): names, employers, schools, links, addresses. */
export function textLeaks(text: string, tokens: readonly string[]): string[] {
  return cardLeaks({ title: "", highlights: [text], fit: "" }, [...tokens]);
}

/** Line 1's parts as code keeps them: any identifying title left out ("경력 6년 · 서울" when the title names an employer). */
export function safeLineParts(
  args: { title: string; years: number | null; location: string | null }, language: CompanyMailLanguage, tokens: readonly string[],
): LineParts {
  const full = { title: args.title || null, years: args.years, location: args.location };
  if (!textLeaks(candidateLine1(full, language), tokens).length) return full;
  const withoutTitle = { ...full, title: null };
  return textLeaks(candidateLine1(withoutTitle, language), tokens).length ? { title: null, years: args.years, location: null } : withoutTitle;
}


/** The facts the line writer reads about one candidate (names stay out of the prompt; the check runs on the output). */
export function memberFactsText(member: StrongMember): string {
  return [
    member.headline ? `Headline: ${member.headline}` : null,
    member.years !== null ? `Career years: ${Math.floor(member.years)}` : null,
    ...member.experiences.slice(0, 5).map((row) =>
      `- ${row.role ?? "?"} @ ${row.company ?? "?"}${row.current ? " (now)" : ""}${row.description ? `: ${row.description.replace(/\s+/g, " ").slice(0, 240)}` : ""}`),
  ].filter(Boolean).join("\n");
}

/**
 * The facts the line writer reads about an interested outside candidate: the headline and the current company only.
 * Their profile text is free text whose past employers and schools the leak check cannot list (mailTokens knows only
 * the name, headline and current company), so it never reaches the writer: a line it cannot check is not written.
 */
export function personFactsText(person: InterestedPerson): string {
  return [
    person.headline ? `Headline: ${person.headline}` : null,
    person.currentCompany ? `Current company: ${person.currentCompany}` : null,
  ].filter(Boolean).join("\n");
}

/** One request to the line writer (agent/companyMail.server.ts writeCompanyLines). */
export type LineRequest = {
  language: CompanyMailLanguage;
  posting: { companyName: string; title: string; text: string };
  /**
   * translate: on an English mail, the parts of the candidate's line 1 that code kept (safeLineParts) and that are
   * written in Korean (a member's title or place as their profile writes it), for the writer to give in English, as
   * Harper's intro mail does (org/introEmail.ts). Only those words go: code builds line 1 again from the answer.
   */
  candidates: Array<{ label: string; facts: string; translate?: { title?: string; place?: string } }>;
  /** Whose spend it is (the interested candidate the mail is for). */
  personId: string;
};

/** Line 1's parts (companyMailCopy.ts candidateLine1). */
export type LineParts = { title: string | null; years: number | null; location: string | null };

/** What the writer gave for one label: line 2, and the asked parts of line 1 in English (else empty). */
export type WrittenLine = { line: string; title: string; place: string };

export type LineWriter = (request: LineRequest) => Promise<Record<string, WrittenLine>>;

/** The line writer's output: one line per label, and line 1's title and place in English when any is asked for. */
export function companyLineSchema(request: Pick<LineRequest, "candidates">) {
  const translate = request.candidates.some((candidate) => candidate.translate);
  const parts = translate ? { title: { type: "string" }, place: { type: "string" } } : {};
  return {
    type: "object",
    additionalProperties: false,
    required: ["lines"],
    properties: {
      lines: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["label", "line", ...Object.keys(parts)],
          properties: { label: { type: "string" }, line: { type: "string" }, ...parts },
        },
      },
    },
  };
}

const HANGUL = /[\u3131-\u318e\uac00-\ud7a3]/;

/**
 * One candidate for the writer: on an English mail, line 1's title and place go along to be given in English, each
 * only when it is there and written in Korean.
 */
export function lineAsk(label: string, facts: string, parts: LineParts, language: CompanyMailLanguage): LineRequest["candidates"][number] {
  const title = language === "en" && parts.title && HANGUL.test(parts.title) ? parts.title : null;
  const place = language === "en" && parts.location && HANGUL.test(parts.location) ? parts.location : null;
  return title || place ? { label, facts, translate: { ...(title ? { title } : {}), ...(place ? { place } : {}) } } : { label, facts };
}

/** Line 1 from code's parts, with the writer's English title and place where it gave usable ones ("" leaves it out). */
export const line1From = (parts: LineParts, written: { title: string | null; place: string | null }, language: CompanyMailLanguage) =>
  candidateLine1({ title: written.title ?? parts.title, years: parts.years, location: written.place ?? parts.location }, language);

/**
 * The line writer's prompt (agent/companyMail.server.ts writeCompanyLines): facts in, one plain line per candidate
 * out. Names and employers are in the facts (they say what the work was); the rule keeps them out of the line, and
 * checkedLines checks every line in code before it is used.
 */
export function companyLinePrompt(request: LineRequest): { system: string; user: string } {
  const ko = request.language === "ko";
  const system = [
    "You write one short line per candidate for an email Harper sends to a company's hiring team about one of its job postings.",
    "Each line says one concrete thing the candidate has done that matters for this posting: what they built, ran or led, with a number when the facts give one. Only what the facts say.",
    "The company has not met these people: never write a person's name, any employer, client, product or school name, a link, an email address or a phone number. When the kind of company matters, say the kind ('a fintech startup', '국내 증권사').",
    ko
      ? "Write in Korean, in everyday words, as one short phrase without a subject or a period, like '결제 API를 처음부터 만들어 하루 100만 건 규모로 운영' (at most 60 characters)."
      : "Write in English, as one short phrase without a subject or a period, like 'Built a payments API from scratch and runs it at about 1M requests a day' (at most 110 characters).",
    "No hype words, no markdown, no emoji. Give every label exactly one line; when the facts say nothing concrete, give an empty line.",
    request.candidates.some((candidate) => candidate.translate)
      ? "title, place: for a candidate with a TITLE or PLACE to translate, those words in English: the title as a natural English job title (e.g. '백엔드 개발자' → 'Backend Engineer'; keep a familiar title such as CTO), the place's English name (e.g. '서울' → 'Seoul'). Translate only the given words and add nothing: never a company, school or name. Empty when none is given."
      : "",
  ].filter(Boolean).join("\n");
  const user = [
    `POSTING: ${request.posting.title} · ${request.posting.companyName}`,
    request.posting.text.replace(/\s+/g, " ").trim().slice(0, 3_000),
    "",
    "CANDIDATES",
    ...request.candidates.map((candidate) => [
      `[${candidate.label}]`, candidate.facts,
      candidate.translate?.title ? `TITLE to translate: ${candidate.translate.title}` : null,
      candidate.translate?.place ? `PLACE to translate: ${candidate.translate.place}` : null,
    ].filter(Boolean).join("\n")),
  ].join("\n");
  return { system, user };
}

/** The writer's output by label (anything malformed reads as no line). */
export function parseCompanyLines(value: unknown): Record<string, WrittenLine> {
  const lines = value && typeof value === "object" ? (value as { lines?: unknown }).lines : null;
  if (!Array.isArray(lines)) return {};
  return Object.fromEntries(lines.flatMap((item) => {
    const label = typeof item?.label === "string" ? item.label.trim() : "";
    const line = typeof item?.line === "string" ? item.line : "";
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    return label ? [[label, { line, title: text(item?.title), place: text(item?.place) }]] : [];
  }));
}

/**
 * Line 2 of each candidate, written by the model and checked in code (agent/cardPrivacy.ts): a line that names
 * anyone, an employer or a school, or carries a link or an address, is written once more; still leaking (or
 * missing), the candidate gets no line 2 (an interested one then shows only as "한 분 더", a member is not shown).
 * title, place: line 1's parts in English where they were asked for, each kept only when it is short, has no Korean
 * letters left and passes the same check (a title also loses anything after "at", "@", "|" …: plainTitle); else
 * null, and that part stays as code kept it. A title whose English names someone, an employer or a school is left
 * out ("": the Korean one most likely names them too, in a form the check cannot read).
 */
export async function checkedLines(args: {
  write: LineWriter; request: Omit<LineRequest, "candidates">; candidates: LineRequest["candidates"]; tokens: readonly string[];
}): Promise<Map<string, { line: string; title: string | null; place: string | null }>> {
  const kept = new Map<string, { line: string; title: string | null; place: string | null }>();
  const oneLine = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
  const usable = (value: string, max: number) => (value && value.length <= max && !HANGUL.test(value) ? value : null);
  const englishTitle = (value: unknown) => {
    const text = oneLine(value);
    if (textLeaks(text, args.tokens).length) return "";
    return usable(text.length <= 60 ? plainTitle(text) : "", 60);
  };
  const englishPlace = (value: unknown) => {
    const text = usable(oneLine(value), 40);
    return text && !textLeaks(text, args.tokens).length ? text : null;
  };
  let ask = args.candidates;
  for (let attempt = 0; attempt < 2 && ask.length; attempt += 1) {
    const written = await args.write({ ...args.request, candidates: ask });
    for (const candidate of ask) {
      const got = written[candidate.label];
      const line = oneLine(got?.line).slice(0, 200);
      if (!line || textLeaks(line, args.tokens).length) continue;
      kept.set(candidate.label, {
        line,
        title: candidate.translate?.title ? englishTitle(got?.title) : null,
        place: candidate.translate?.place ? englishPlace(got?.place) : null,
      });
    }
    ask = ask.filter((candidate) => !kept.has(candidate.label));
  }
  return kept;
}

/** A customer workspace as the customer check reads it (agent/companyMail.server.ts isCustomer). */
export type CustomerWorkspace = { id: string; names: Array<string | null>; domains: Array<string | null> };

const SHARED_HOST = /(^|\.)(linkedin\.com|notion\.site|notion\.so|oopy\.io|github\.io|github\.com|instagram\.com|facebook\.com|wixsite\.com|blogspot\.com|tistory\.com|medium\.com|google\.com|sites\.google\.com)$/i;

/** A host for comparing: lower case, no scheme, "www." or path; null for hosts many companies share. */
export function comparableHost(value: string | null | undefined): string | null {
  const host = String(value ?? "").trim().replace(/^https?:\/\//i, "").split(/[/:?#]/)[0].toLowerCase().replace(/^www\./, "");
  return host && host.includes(".") && !SHARED_HOST.test(host) ? host : null;
}

/**
 * Whether a posting's company is a Harper customer: the same workspace, the same name once (주)/legal suffixes and
 * punctuation are set aside (cardPrivacy isSameOrg), or the same web domain (or a subdomain of it). A wrong "yes"
 * only means no company mail, so the match leans that way.
 */
export function matchesCustomer(
  customers: readonly CustomerWorkspace[], posting: { names: readonly string[]; domain: string | null; workspaceId: string | null },
): boolean {
  const domain = comparableHost(posting.domain);
  return customers.some((customer) =>
    (posting.workspaceId !== null && customer.id === posting.workspaceId)
    || customer.names.some((name) => posting.names.some((other) => isSameOrg(name, other)))
    || (domain !== null && customer.domains.some((value) => {
      const host = comparableHost(value);
      return host !== null && (host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`));
    })));
}

// ---------------------------------------------------------------------------------------------------------------
// One tick

/** A posting as the company mail reads it (agent/companyMail.server.ts readCompanyPosting). */
export type CompanyPostingFacts = {
  postingUrl: string;
  roleId: string | null;
  companyName: string;
  title: string;
  location: string | null;
  /** Not closed, expired or gone. */
  open: boolean;
  /** An outside (public) posting; customer Roles go through the company's Slack. */
  outside: boolean;
  /** The company is a Harper customer (a workspace of theirs on Harper). */
  customer: boolean;
  /** The posting's text: the address, the member search and the Role the landing makes read it. */
  text: string;
  companyDomain: string | null;
  language: CompanyMailLanguage;
};

export type CompanyAddress = { email: string; source: "posting" | "lookup" } | { waiting: string } | { none: string };

/** A mail ready to go (agent/companyMail.server.ts sendCompanyMail logs it and calls the provider). */
export type OutgoingCompanyMail = {
  id: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  language: CompanyMailLanguage;
  posting: CompanyPostingFacts;
  /** The interested candidate the mail is for (gtm_mails.agent_person_id): the earliest new one. */
  personId: string;
  facts: CompanyMailFacts;
};

/**
 * sent; blocked (this mail cannot go: a note on the candidates' timelines); paused (the provider or the sender
 * settings: sending stops for the tick and the run shows why); later (the daily cap filled up or the agent was turned
 * off meanwhile: nothing more this tick, nothing to show).
 */
export type CompanySendResult =
  | { status: "sent" } | { status: "blocked"; reason: string } | { status: "paused"; reason: string } | { status: "later"; reason: string };

/**
 * Ashley's writer for a thread the company already answered (the Ashley reply worker's; injected): her plain
 * paragraphs for this mail from the company thread's history only (never a candidate's), or null to hand it to a
 * human. The candidate facts given are the checked, nameless lines; the result is checked again before it goes.
 */
export type CompanyHistoryWriter = (input: {
  counterpartEmail: string;
  /** The thread's company mails (the first is its root), oldest first. */
  threadMailIds: string[];
  language: CompanyMailLanguage;
  posting: { companyName: string; title: string; url: string };
  visible: number;
  previousVisible: number;
  newCandidates: Array<{ line1: string; line2: string | null; question: string | null }>;
}) => Promise<{ bodyText: string } | null>;

export type CompanyMailIo = {
  now: Date;
  senderName: string;
  /** The send window (sendWeekdays / sendStartHour / sendEndHour) is open now. */
  windowOpen: boolean;
  /** The tick still has time for another mail. */
  timeLeft: () => boolean;
  /** Company mails left of today's cap (company mails have their own, apart from the candidate mails'). */
  quotaLeft: () => Promise<number>;
  stopped: () => Promise<boolean>;
  signals: (since: string) => Promise<InterestSignal[]>;
  posting: (signals: readonly InterestSignal[]) => Promise<CompanyPostingFacts | null>;
  previousMails: (postingUrl: string) => Promise<CompanyMailRecord[]>;
  /** Company mails sent today (Korea time): one mail per company a day. */
  mailedToday: () => Promise<Array<{ companyName: string; toEmail: string }>>;
  /**
   * Ashley already wrote to this address on now's Korea-time day (a reply, or the joined mail): the company mail waits
   * for the next send day, as her mails wait for a company mail of the day (one mail per address a day, Shaun 11/22).
   */
  ashleyMailedToday?: (email: string) => Promise<boolean>;
  isHumanOwned: (mailId: string) => Promise<boolean>;
  /** The company wrote back in the thread (its history has a mail from that address since `since`). */
  companyReplied: (toEmail: string, since: string) => Promise<boolean>;
  person: (personId: string) => Promise<InterestedPerson | null>;
  /**
   * The posting's strong Harper members (counted again when stale or after `newestSignalAt`), or null while they are not
   * counted this tick (the mail waits). agreedSince: when the mail's oldest new agreement started waiting (heldAt, else
   * when it came); once that is COMPANY_MEMBERS_WAIT_MS ago, a posting whose members cannot be counted now goes with the
   * ones counted before, or none. Sourcing passes none and always waits.
   */
  members: (posting: CompanyPostingFacts, newestSignalAt: string, agreedSince?: string) => Promise<StrongMember[] | null>;
  /** The posting's address (a paid lookup started for it is logged under `personId`, the interested candidate). */
  address: (posting: CompanyPostingFacts, personId: string) => Promise<CompanyAddress>;
  suppressed: (email: string) => Promise<boolean>;
  /**
   * The company is one Ops blocked (settings.signals.blockedDomains: the address's domain, or a name that is surely a
   * blocked company; exclusion.server.ts isBlockedCompany). Absent: none is blocked.
   */
  blockedCompany?: (input: { names?: readonly string[]; email?: string | null }) => Promise<boolean>;
  writeLines: LineWriter;
  newMailId: () => string;
  links: (mailId: string) => { landingUrl: string; unsubscribeUrl: string };
  send: (mail: OutgoingCompanyMail) => Promise<CompanySendResult>;
  /** A line on the candidate's timeline (once per text). */
  note: (personId: string, text: string) => Promise<void>;
  writeWithHistory?: CompanyHistoryWriter;
  /**
   * The nudges of threads whose company did not answer an ask (askFollowup.ts), before the interest mails and
   * sourcing; none: no nudge this tick (Ashley's focus, a tick without the interest mails, the /ops switch off).
   */
  nudges?: CompanyNudgeIo;
  /** Company sourcing (Shaun 11/23): the hiring posts' mails, after the interest mails; none: no sourcing. */
  sourcing?: CompanySourcingIo;
};

/** What the nudge part of the tick reads (agent/askFollowup.server.ts). */
export type CompanyNudgeIo = {
  /** Threads whose nudge is due now, oldest due first (askFollowup.ts planAskFollowups). */
  due: () => Promise<ThreadNudge[]>;
  /** Nudges made on now's Korea-time day (any status): at most NUDGES_A_DAY. */
  madeToday: () => Promise<number>;
  /** The thread's nudge id, derived from the thread (one nudge per thread, ever: a second insert conflicts). */
  mailId: (threadRootId: string) => string;
};

/** What the sourcing part of the tick reads and writes (agent/companyMail.server.ts). */
export type CompanySourcingIo = {
  /**
   * Mails the company_post channel may still send today (0 while it is off): its S0s and the S3s in their threads
   * together, within settings.channels.company_post.dailyMax.
   */
  roomLeft: () => Promise<number>;
  /** Hiring posts not handled yet (no skip reason, no company mail), newest post first, within SOURCING_POST_MAX_DAYS. */
  leads: () => Promise<SourcingLead[]>;
  /** Company mails (any campaign) of the last SOURCING_RECENT_DAYS days. */
  recentMails: () => Promise<RecentCompanyMail[]>;
  /** The company is a Harper customer (companyMail.server.ts isCustomer). */
  customer: (names: readonly string[], domain: string | null) => Promise<boolean>;
  /** The company's web domain: the post's own website if it shows one, else a workspace of that name's homepage. */
  companyDomain: (names: readonly string[], postWebsite: string | null) => Promise<string | null>;
  /**
   * The one model call that reads the opening; null when today's cost cap is reached (the post waits for a later
   * tick, unmarked). Throws when the model is down (the post waits a tick).
   */
  readOpening: (lead: SourcingLead) => Promise<SourcedOpening | null>;
  /** Keeps the opening on the row's timeline (openingNote), so it is read once. */
  keepOpening: (personId: string, opening: SourcedOpening) => Promise<void>;
  /** The paid lookup for the poster at the company (the posting's own lookup, with the poster as the one to find). */
  address: (posting: CompanyPostingFacts, lead: SourcingLead) => Promise<CompanyAddress>;
  /** Marks the row handled with why (gtm_agent_people.skip_reason = reason, and a timeline note). */
  skip: (personId: string, reason: SourcingSkipReason, detail?: string | null) => Promise<void>;
};

/**
 * byPosting: what became of each posting the tick looked at (postingKey → "sent", or why it waits; a posting the tick
 * did not reach has none).
 */
export type CompanyMailTickResult = {
  sent: number; problems: string[]; paused: string | null; waiting: Record<string, number>; byPosting: Record<string, string>;
  /** Nudges sent (also in `sent`), and why due nudges wait (apart from byPosting, which Ashley's focus reads). */
  nudged?: number;
  nudgeWaits?: Record<string, number>;
};

/** A line on the timeline of each candidate a nudge raised again (askFollowup.ts). */
export const NUDGE_NOTE = "회사 답이 없어 회사에 한 번 더 물어봄 · ";

/** sendCompanyMail's "blocked" reason for a mail whose id is taken (a thread's nudge made before): nothing to do. */
export const DUPLICATE_MAIL = "duplicate_mail_id";

/**
 * Why a posting's company mail can never go as things are (the rest of runCompanyMailsWith's reasons clear by
 * themselves: the day's cap, one mail per company a day, the writer or the provider down, the hours …). Ashley tells a
 * candidate whose agreement meets one of these that she could not ask (ashleyAgent.ts), instead of waiting for it.
 */
export const COMPANY_MAIL_WONT_GO: ReadonlySet<string> = new Set([
  "posting_unknown", "skipped", "human_owned", "person_unknown", "stopped_only", "test_only", "not_agreed", "no_address",
  "suppressed", "blocked_company", "question_leak", "company_replied", "blocked",
]);

/** A company mail's wait reason in words (timeline notes and Slack). */
export function companyWaitLabel(reason: string | null | undefined): string {
  const labels: Record<string, string> = {
    daily_cap: "오늘 보낼 수 있는 메일 수를 다 썼어요",
    sender_wait: "보낼 수 있는 메일함이 지금 없어요",
    agent_off: "에이전트가 꺼져 있어요",
    company_mailed_today: "오늘 이 회사에 이미 회사 메일을 보냈어요 (회사마다 하루 한 통)",
    ashley_mailed_today: "Ashley가 오늘 이미 이 회사 주소에 메일을 보냈어요",
    thread_id_pending: "앞 회사 메일의 Message-ID를 아직 못 받았어요",
    channel_full: "회사 소싱 채널의 오늘 한도가 찼어요",
    members_not_counted: "Harper 회원 검색이 이번 실행에서 돌지 못했어요",
    address_waiting: "채용 담당자 주소를 찾는 중이에요",
    lines_error: "후보 요약 줄을 쓰지 못했어요 (모델 오류)",
    paused: "메일 발송이 잠시 멈췄어요",
    no_address: "회사 메일을 보낼 주소가 없어요",
    suppressed: "회사 주소가 연락 받지 않기 목록에 있어요",
    blocked_company: "막은 회사예요",
    question_leak: "질문에 이름·회사·학교·링크가 들어 있어요",
    mail_leak: "후보 요약 줄에 이름·회사·학교·링크가 들어가 다시 써야 해요",
    no_time: "이번 실행에 회사 메일을 보낼 시간이 남지 않았어요",
    not_reached: "보내는 시간이 아니거나 이번 실행에서 차례가 오지 않았어요",
    company_mails_stopped: "스팸 신고로 회사 메일이 멈춰 있어요",
    no_sender_user: "회사 메일을 기록할 Ops 사용자가 없어요 (설정을 한 번 저장해 주세요)",
    error: "회사 메일을 보내다 오류가 났어요",
    company_replied: "회사가 답한 스레드라 사람이 이어 써야 해요",
    human_owned: "사람이 답한 회사 스레드예요",
    blocked: "메일 서비스가 이 주소로 보내기를 거절했어요",
    skipped: "공고가 닫혔거나 회사 메일을 보내지 않는 공고예요",
    posting_unknown: "공고를 찾지 못했어요",
    // A thread's nudge (askFollowup.ts) waits.
    posting_closed: "공고가 닫혀 회사에 다시 묻지 않아요",
    thread_gone: "회사 스레드를 찾지 못했어요",
    already: "이 스레드에는 이미 다시 묻는 메일이 있어요",
    nudges_a_day: "오늘 다시 묻는 메일 수를 다 썼어요",
  };
  return reason ? labels[reason] ?? reason : "이번 실행에서 회사 메일 차례가 오지 않았어요";
}

/** The default when no writer is wired: the thread goes to a human (a timeline line says so). */
const HAND_TO_HUMAN = "회사가 답장한 스레드라 고정 문구 대신 사람이 이어 써야 해요 (회사 메일을 보내지 않았어요)";

function headersFor(thread: readonly CompanyMailRecord[]): Record<string, string> | null {
  const ids = thread.map((mail) => mail.rfcMessageId).filter((id): id is string => Boolean(id)).map((id) => `<${id}>`);
  if (!ids.length) return null;
  return { "In-Reply-To": ids[ids.length - 1], References: ids.join(" ") };
}

/**
 * The signal's agreement still stands: they agreed, and no Ashley reply told them since that she could not ask
 * (askClosedAt). Only such an agreement starts a company mail.
 */
export const agreedNow = (signal: Pick<InterestSignal, "summaryConsent" | "askClosedAt">) => signal.summaryConsent && !signal.askClosedAt;

/** A posting a candidate agreed for while Ashley's reply to them waits for its company mail (signals held, heldAt). */
const replyWaits = (group: readonly InterestSignal[]) => group.some((signal) => agreedNow(signal) && Boolean(signal.heldAt));

/**
 * One tick's company mails. Postings whose candidate waits for Ashley's reply on this mail go first, then the rest in
 * the order their interest came (oldest first): 12/2-12/7 the oldest postings, which could never go (no address, a
 * question that names someone), came first every tick and took the tick's member searches, so 7 agreed postings never
 * got their turn. Returns what went out, the problems for the run (the stop's red line), a provider pause (sending
 * stops for the tick), and why postings wait (in all and per posting).
 */
export async function runCompanyMailsWith(io: CompanyMailIo): Promise<CompanyMailTickResult> {
  const result: CompanyMailTickResult = { sent: 0, problems: [], paused: null, waiting: {}, byPosting: {} };
  // The posting the loop is on: its wait is kept per posting too (byPosting).
  let current: string | null = null;
  const wait = (reason: string) => {
    result.waiting[reason] = (result.waiting[reason] ?? 0) + 1;
    if (current) result.byPosting[current] = reason;
  };
  if (await io.stopped()) {
    result.problems.push(COMPANY_MAILS_STOPPED);
    return result;
  }
  if (!io.windowOpen) return result;
  const since = new Date(io.now.getTime() - COMPANY_SIGNAL_DAYS * DAY_MS).toISOString();
  // Only a posting someone agreed for can get a mail (meetsCompanySendRule below): the rest wait as not_agreed without
  // being read. On 12/7 77 of the 97 postings with interest in 30 days had no agreement, and reading each of them
  // (posting, earlier mails, people), oldest first, used the step's time before it reached the agreed postings of
  // 12/2-12/7.
  const raw = await io.signals(since);
  const all = [...interestByPosting(raw, since).values()];
  for (const group of all) {
    if (group.some(agreedNow)) continue;
    current = postingKey(group[0].postingUrl);
    wait("not_agreed");
  }
  current = null;
  const groups = all.filter((group) => group.some(agreedNow))
    .sort((a, b) => Number(replyWaits(b)) - Number(replyWaits(a)) || a[0].at.localeCompare(b[0].at));
  const today = groups.length ? await io.mailedToday() : [];
  const mailedCompanies = new Set(today.map((mail) => companyKey(mail.companyName)).filter(Boolean));
  const mailedAddresses = new Set(today.map((mail) => mail.toEmail.toLowerCase()));
  // The nudges go before the interest mails (12/11): the interest mails are a backstop that reads every agreed posting
  // until the tick's send deadline (44 of them on 12/11, never finished), so nudges after them never had time and none
  // went. At most NUDGES_PER_TICK a tick, so the interest mails keep the tick's other places.
  let halted = io.nudges
    ? await runCompanyNudges(io, io.nudges, result, { raw, mailedCompanies, mailedAddresses, readToday: groups.length > 0 })
    : false;

  // Then the interest mails; the sourced ones only when nothing stopped the tick (Shaun 11/23).
  for (const group of groups) {
    if (halted) break;
    if (result.sent >= COMPANY_MAILS_PER_TICK || !io.timeLeft()) { halted = true; break; }
    current = postingKey(group[0].postingUrl);
    if (await io.quotaLeft() <= 0) { wait("daily_cap"); halted = true; break; }
    const posting = await io.posting(group);
    if (!posting) { wait("posting_unknown"); continue; }
    const previous = await io.previousMails(posting.postingUrl);
    const step = companyMailStep({ posting, interested: group, previous });
    if (step.action === "skip") {
      if (step.note) for (const signal of group) await io.note(signal.personId, step.reason);
      wait("skipped");
      continue;
    }
    const key = companyKey(posting.companyName);
    if ((key && mailedCompanies.has(key)) || previous.some((mail) => mailedAddresses.has(mail.toEmail.toLowerCase()))) {
      wait("company_mailed_today");
      continue;
    }
    const thread = step.action === "followup" ? step.thread : [];
    if (thread.length) {
      let owned = false;
      for (const mail of thread) owned ||= await io.isHumanOwned(mail.id);
      if (owned) {
        for (const signal of step.interested) await io.note(signal.personId, "사람이 답한 회사 스레드라 회사 메일을 자동으로 보내지 않아요");
        wait("human_owned");
        continue;
      }
      // The Message-ID of the last mail is read back from the provider within minutes: wait for it to thread.
      if (thread[thread.length - 1].rfcMessageId === null) { wait("thread_id_pending"); continue; }
    }
    // A sourced thread's S3 counts toward the company_post channel's daily max, and waits while it is off or full.
    const sourced = thread.find((mail) => mail.facts?.channel === "company_post")?.facts ?? null;
    if (sourced && (await io.sourcing?.roomLeft() ?? 0) <= 0) { wait("channel_full"); continue; }

    // Who the mail is about: every interested candidate of the thread so far plus the new ones. Test candidates
    // never reach a real company (a company address is never a Harper one), so they start nothing, not even a lookup.
    const loaded = await Promise.all(step.interested.map(async (signal) => ({ signal, person: await io.person(signal.personId) })));
    const known = loaded.filter((item): item is { signal: InterestSignal; person: InterestedPerson } => Boolean(item.person));
    if (!known.length) { wait("person_unknown"); continue; }
    const fresh = known.filter((item) => !item.person.isTest && !item.person.stopped);
    if (!fresh.length) { wait(known.some((item) => item.person.stopped) ? "stopped_only" : "test_only"); continue; }
    // The rule before the address: a paid lookup only for a posting whose mail would go.
    const consented = fresh.filter((item) => agreedNow(item.signal));
    if (!meetsCompanySendRule({ agreed: consented.length, hasAddress: true })) { wait("not_agreed"); continue; }
    // Only the agreed candidates' questions go (Shaun 11/21 17:04: a question goes with the candidate's agreement). One
    // that names a candidate never goes: known before any paid lookup or member search (checked again with the members'
    // names once they are counted).
    const questions = consented.map((item) => item.signal.question?.trim() ?? "").filter(Boolean);
    const questionLeaks = (tokens: readonly string[]) => questions.some((question) => textLeaks(question, tokens).length);
    if (questionLeaks(mailTokens(fresh.map((item) => item.person), []))) {
      for (const { signal } of consented) await io.note(signal.personId, "질문에 이름·회사·학교·링크가 들어 있어 회사 메일을 보내지 않고 사람에게 넘겨요");
      wait("question_leak");
      continue;
    }
    const earlierIds = [...new Set(thread.flatMap((mail) => mail.facts?.interestedPersonIds ?? []))];
    // New since the last mail: not counted before, or agreeing now (a person counted earlier who still has not agreed
    // is not "more interest" again, review 11/21).
    const counted = new Set(earlierIds);
    const newcomers = fresh.filter((item) => !counted.has(item.signal.personId) || agreedNow(item.signal));
    const stoppedIds = new Set(known.filter((item) => item.person.stopped).map((item) => item.signal.personId));
    const interestedIds = [...new Set([...earlierIds, ...fresh.map((item) => item.signal.personId)])].filter((id) => !stoppedIds.has(id));

    const address: CompanyAddress = thread.length
      ? { email: thread[thread.length - 1].toEmail, source: "lookup" }
      : await io.address(posting, fresh[0].signal.personId);
    if ("waiting" in address) { wait("address_waiting"); continue; }
    if ("none" in address) {
      for (const { signal } of fresh) await io.note(signal.personId, `회사 메일을 보낼 주소가 없어요 · ${address.none}`);
      wait("no_address");
      continue;
    }
    if (!thread.length && mailedAddresses.has(address.email.toLowerCase())) { wait("company_mailed_today"); continue; }
    if (await io.ashleyMailedToday?.(address.email)) { wait("ashley_mailed_today"); continue; }
    if (await io.suppressed(address.email)) {
      for (const { signal } of fresh) await io.note(signal.personId, "회사 주소가 연락 받지 않기 목록에 있어 회사 메일을 보내지 않아요");
      wait("suppressed");
      continue;
    }
    if (await io.blockedCompany?.({ names: [posting.companyName], email: address.email })) {
      for (const { signal } of fresh) await io.note(signal.personId, "막은 회사(채용 플랫폼·서치펌 등)라 회사 메일을 보내지 않아요");
      wait("blocked_company");
      continue;
    }
    // The members last: their search is the slow part, done only for a posting whose mail can go now.
    const agreedSince = consented.map((item) => item.signal.heldAt ?? item.signal.at).sort()[0];
    const members = thread.length ? [] : await io.members(posting, group[group.length - 1].at, agreedSince);
    if (!members) { wait("members_not_counted"); continue; }

    // Lines: agreed candidates first, then members; every line checked against everyone's tokens.
    const tokens = mailTokens(fresh.map((item) => item.person), members);
    if (questionLeaks(tokens)) {
      for (const { signal } of consented) await io.note(signal.personId, "질문에 이름·회사·학교·링크가 들어 있어 회사 메일을 보내지 않고 사람에게 넘겨요");
      wait("question_leak");
      continue;
    }
    const spareMembers = members.slice(0, COMPANY_MEMBER_LINES_MAX + 2);
    const request = { language: posting.language, posting: { companyName: posting.companyName, title: posting.title, text: posting.text }, personId: fresh[0].signal.personId };
    // Line 1's parts by code (an identifying title left out); on an English mail the writer gives Korean ones in English.
    const interestedHeads = consented.map((item) =>
      safeLineParts({ title: plainTitle(item.person.headline), years: null, location: item.person.location }, posting.language, tokens));
    const memberHeads = spareMembers.map((member) =>
      safeLineParts({ title: memberTitle(member), years: member.years, location: member.location }, posting.language, tokens));
    let written: Awaited<ReturnType<typeof checkedLines>>;
    try {
      written = await checkedLines({
        write: io.writeLines, request, tokens,
        candidates: [
          ...consented.map((item, index) => lineAsk(`I${index + 1}`, personFactsText(item.person), interestedHeads[index], posting.language)),
          ...(thread.length ? [] : spareMembers.map((member, index) => lineAsk(`M${index + 1}`, memberFactsText(member), memberHeads[index], posting.language))),
        ],
      });
    } catch (error) {
      // The writer is down: the mail waits for the next tick rather than going without its lines.
      console.warn("[gtm-agent] company mail lines not written", error instanceof Error ? error.message : String(error));
      wait("lines_error");
      continue;
    }
    const interestedLines = consented.flatMap((item, index) => {
      const lines = written.get(`I${index + 1}`);
      if (!lines) return [];
      const line1 = line1From(interestedHeads[index], lines, posting.language);
      return [{ item, line: { line1, line2: lines.line, interested: true, question: item.signal.question } satisfies CompanyCandidateLine }];
    }).slice(0, COMPANY_LINES_MAX);
    const named = new Set(interestedLines.map((entry) => entry.item.signal.personId));
    const unnamed = newcomers.filter((item) => !named.has(item.signal.personId));
    const memberLines = spareMembers.flatMap((member, index) => {
      const lines = written.get(`M${index + 1}`);
      if (!lines) return [];
      return [{ member, line: { line1: line1From(memberHeads[index], lines, posting.language), line2: lines.line, interested: false } satisfies CompanyCandidateLine }];
    }).slice(0, COMPANY_MEMBER_LINES_MAX);
    // {N}: the interested candidates and the members shown (a mail in the thread keeps the first mail's members): the
    // company gets exactly these if it joins.
    const threadMembers = [...new Set(thread.flatMap((mail) => mail.facts?.memberIds ?? []))];
    const memberIds = thread.length ? threadMembers : memberLines.map((entry) => entry.member.talentId);
    const visible = interestedIds.length + memberIds.length;

    const mailId = io.newMailId();
    const links = io.links(mailId);
    const previousVisible = thread.length ? thread[thread.length - 1].facts?.visible ?? 0 : null;
    const earlierCards = thread.flatMap((mail) => mail.facts?.interestedCards ?? []);
    const facts: CompanyMailFacts = {
      variant: thread.length ? "S3" : questions.length ? "S1" : "S2",
      visible,
      previousVisible,
      interestedPersonIds: interestedIds,
      newPersonIds: newcomers.map((item) => item.signal.personId),
      askedPersonIds: [...new Set([...askedPersonIds(thread), ...consented.map((item) => item.signal.personId)])],
      memberIds,
      lines: [
        ...interestedLines.map(({ item, line }) => ({ kind: "interested" as const, id: item.signal.personId, line1: line.line1, line2: line.line2 })),
        ...memberLines.map(({ member, line }) => ({ kind: "member" as const, id: member.talentId, line1: line.line1, line2: line.line2 })),
      ],
      interestedCards: [
        ...earlierCards,
        ...interestedLines.map(({ item, line }) => ({ personId: item.signal.personId, line1: line.line1, line2: line.line2 })),
      ],
      threadRootId: thread[0]?.id ?? null,
      headers: headersFor(thread),
      contactSource: thread.length ? "thread" : address.source,
      ...(sourced ? { channel: "company_post" as const, sourcedPersonId: sourced.sourcedPersonId ?? null, recipientName: sourced.recipientName ?? null } : {}),
    };

    let rendered: { subject: string; html: string; text: string };
    const companyAnswered = thread.length ? await io.companyReplied(address.email, thread[0].createdAt) : false;
    if (companyAnswered) {
      // The company wrote back in this thread: Ashley writes with its history instead of the fixed S3, or a human does.
      const body = io.writeWithHistory ? await io.writeWithHistory({
        counterpartEmail: address.email, threadMailIds: thread.map((mail) => mail.id), language: posting.language,
        posting: { companyName: posting.companyName, title: posting.title, url: posting.postingUrl }, visible,
        previousVisible: previousVisible ?? 0,
        newCandidates: consented.map((item) => {
          const line = interestedLines.find((entry) => entry.item === item)?.line;
          return { line1: line?.line1 ?? "", line2: line?.line2 ?? null, question: item.signal.question };
        }),
      }) : null;
      if (!body?.bodyText.trim() || textLeaks(body.bodyText, tokens).length) {
        for (const { signal } of fresh) await io.note(signal.personId, body ? "Ashley가 쓴 회사 메일에 이름·회사·학교·링크가 있어 보내지 않고 사람에게 넘겨요" : HAND_TO_HUMAN);
        wait("company_replied");
        continue;
      }
      facts.variant = "written";
      rendered = renderWrittenCompanyMail({
        language: posting.language, previousSubject: thread[thread.length - 1].subject, body: body.bodyText, visible,
        senderName: io.senderName, landingUrl: links.landingUrl, unsubscribeUrl: links.unsubscribeUrl,
      });
    } else {
      rendered = renderCompanyMail({
        variant: facts.variant as CompanyMailVariant, language: posting.language, companyName: posting.companyName,
        postingTitle: posting.title, visible, previousVisible, interested: newcomers.length, questions,
        lines: [...interestedLines.map((entry) => entry.line), ...memberLines.map((entry) => entry.line)],
        unnamedInterested: unnamed.length,
        previousSubject: thread.length ? thread[thread.length - 1].subject : null,
        recipientName: facts.recipientName ?? null,
        senderName: io.senderName, landingUrl: links.landingUrl, unsubscribeUrl: links.unsubscribeUrl,
      });
    }
    // Every slot once more, as it goes in the mail (line 1 is built from titles and places; the fixed words are code's).
    const slots = [
      ...facts.lines.flatMap((line) => [line.line1, line.line2 ?? ""]),
      ...questions,
    ].join("\n");
    if (textLeaks(slots, tokens).length) {
      for (const { signal } of fresh) await io.note(signal.personId, "회사 메일에 이름·회사·학교·링크가 들어가 보내지 않았어요");
      wait("mail_leak");
      continue;
    }

    const sent = await io.send({
      id: mailId, to: address.email, subject: rendered.subject, html: rendered.html, text: rendered.text,
      headers: facts.headers ?? {}, language: posting.language, posting, personId: fresh[0].signal.personId, facts,
    });
    if (sent.status === "paused") { result.paused = sent.reason; result.byPosting[current] = "paused"; halted = true; break; }
    if (sent.status === "later") { wait(sent.reason); halted = true; break; }
    if (sent.status === "blocked") {
      for (const { signal } of fresh) await io.note(signal.personId, `회사 메일을 보내지 않았어요 · ${sent.reason}`);
      wait("blocked");
      continue;
    }
    result.sent += 1;
    result.byPosting[current] = "sent";
    if (key) mailedCompanies.add(key);
    mailedAddresses.add(address.email.toLowerCase());
    for (const { signal } of newcomers) {
      await io.note(signal.personId, `회사 메일 보냄 (${facts.variant}) · ${posting.companyName} · ${posting.title} · 보이는 후보 ${visible}명`);
    }
  }
  current = null;
  if (!halted && io.sourcing) await runSourcedMails(io, io.sourcing, result, wait);
  return result;
}

/** The question a candidate's agreement carried in a thread: their latest one for the posting up to that mail. */
function carriedQuestion(raw: readonly InterestSignal[], personId: string, postingUrl: string, carriedAt: string): string | null {
  const key = postingKey(postingUrl);
  const asked = raw.filter((signal) => signal.personId === personId && postingKey(signal.postingUrl) === key && signal.at <= carriedAt)
    .sort((a, b) => a.at.localeCompare(b.at));
  for (let index = asked.length - 1; index >= 0; index -= 1) {
    const question = asked[index].question?.trim();
    if (question) return question;
  }
  return null;
}

/**
 * The nudges (askFollowup.ts: the company did not answer an ask NUDGE_AFTER_HOURS after the thread's last mail): one
 * mail in the thread that raises its open asks again, under every rule a company mail has (the tick's window and
 * places, the day's cap and the thread mailbox's, one mail per company a day, a person's thread, the company's reply,
 * Ashley's mail of the day, the opt-out list, a blocked company, the company_post channel), at most NUDGES_PER_TICK a
 * tick and NUDGES_A_DAY a day. It quotes the questions as they went (checked again for names) and links the landing of
 * the mail it follows (never its own: one Role per company mail). Its id comes from the thread, so a thread gets one
 * nudge ever. Returns whether the tick stopped (no time or places left, the cap, the provider).
 */
async function runCompanyNudges(
  io: CompanyMailIo, nudges: CompanyNudgeIo, result: CompanyMailTickResult,
  day: { raw: readonly InterestSignal[]; mailedCompanies: Set<string>; mailedAddresses: Set<string>; readToday: boolean },
): Promise<boolean> {
  const waits: Record<string, number> = result.nudgeWaits ?? {};
  result.nudgeWaits = waits;
  const wait = (reason: string) => { waits[reason] = (waits[reason] ?? 0) + 1; };
  const due = await nudges.due();
  if (!due.length) return false;
  let left = Math.max(0, NUDGES_A_DAY - await nudges.madeToday());
  // The interest mails read today's company mails only when some posting had an agreement.
  if (!day.readToday) {
    for (const mail of await io.mailedToday()) {
      const key = companyKey(mail.companyName);
      if (key) day.mailedCompanies.add(key);
      day.mailedAddresses.add(mail.toEmail.toLowerCase());
    }
  }
  let sentThisTick = 0;
  for (const nudge of due) {
    if (result.sent >= COMPANY_MAILS_PER_TICK || !io.timeLeft()) return true;
    // The tick's nudges are done; the rest of the tick (the interest mails) goes on.
    if (sentThisTick >= NUDGES_PER_TICK) return false;
    if (left <= 0) { wait("nudges_a_day"); return false; }
    if (await io.quotaLeft() <= 0) { wait("daily_cap"); return true; }
    const signals = day.raw.filter((signal) => postingKey(signal.postingUrl) === postingKey(nudge.postingUrl));
    const posting = signals.length ? await io.posting(signals) : null;
    if (!posting) { wait("posting_unknown"); continue; }
    if (!posting.open || !posting.outside || posting.customer) { wait("posting_closed"); continue; }
    const thread = (await io.previousMails(posting.postingUrl)).filter((mail) => (mail.facts?.threadRootId ?? mail.id) === nudge.threadRootId);
    const earlier = thread.filter((mail) => mail.facts?.variant !== "nudge");
    const last = earlier[earlier.length - 1];
    if (!last) { wait("thread_gone"); continue; }
    if (earlier.length !== thread.length) { wait("already"); continue; }
    // Its Message-ID is read back from the provider within minutes: the nudge waits to thread under it.
    if (last.rfcMessageId === null) { wait("thread_id_pending"); continue; }
    const address = last.toEmail.trim().toLowerCase();
    const key = companyKey(posting.companyName);
    if ((key && day.mailedCompanies.has(key)) || day.mailedAddresses.has(address)) { wait("company_mailed_today"); continue; }
    let owned = false;
    for (const mail of thread) owned ||= await io.isHumanOwned(mail.id);
    if (owned) { wait("human_owned"); continue; }
    if (await io.companyReplied(address, thread[0].createdAt)) { wait("company_replied"); continue; }
    if (await io.ashleyMailedToday?.(address)) { wait("ashley_mailed_today"); continue; }
    if (await io.suppressed(address)) { wait("suppressed"); continue; }
    if (await io.blockedCompany?.({ names: [posting.companyName], email: address })) { wait("blocked_company"); continue; }
    const sourced = thread.find((mail) => mail.facts?.channel === "company_post")?.facts ?? null;
    if (sourced && (await io.sourcing?.roomLeft() ?? 0) <= 0) { wait("channel_full"); continue; }

    // The asks it raises again: the planner's, as long as their candidate can still be reached (not stopped, not a test).
    const people = (await Promise.all(nudge.personIds.map((id) => io.person(id))))
      .filter((person): person is InterestedPerson => Boolean(person) && !person!.isTest && !person!.stopped);
    if (!people.length) { wait("stopped_only"); continue; }
    const covered = people.map((person) => person.personId);
    const questions = covered.flatMap((personId) => {
      const carrier = earlier.find((mail) => askedPersonIds([mail]).has(personId));
      const question = carrier ? carriedQuestion(day.raw, personId, posting.postingUrl, carrier.createdAt) : null;
      return question ? [question] : [];
    });
    const tokens = mailTokens(people, []);
    if (questions.some((question) => textLeaks(question, tokens).length)) {
      for (const personId of covered) await io.note(personId, "질문에 이름·회사·학교·링크가 들어 있어 회사에 다시 묻지 않았어요");
      wait("question_leak");
      continue;
    }

    const mailId = nudges.mailId(nudge.threadRootId);
    const visible = last.facts?.visible ?? 0;
    const facts: CompanyMailFacts = {
      variant: "nudge",
      visible,
      previousVisible: visible,
      // Counted by the earlier mails already: a later S3's union of the thread is the same with it.
      interestedPersonIds: covered,
      newPersonIds: [],
      // Explicit: askedPersonIds() reads interestedPersonIds where this is missing, and the nudge carries no agreement.
      askedPersonIds: [],
      // The landing stays the earlier mail's (memberIds, interestedCards): a later S3 never doubles them.
      memberIds: [],
      lines: [],
      interestedCards: [],
      threadRootId: nudge.threadRootId,
      headers: headersFor(thread),
      contactSource: "thread",
      nudgedMailId: last.id,
      nudgedPersonIds: covered,
      ...(sourced ? { channel: "company_post" as const, sourcedPersonId: sourced.sourcedPersonId ?? null, recipientName: sourced.recipientName ?? null } : {}),
    };
    const rendered = renderCompanyNudge({
      language: posting.language, companyName: posting.companyName, postingTitle: posting.title, questions,
      interested: covered.length, visible, recipientName: facts.recipientName ?? null, previousSubject: last.subject,
      senderName: io.senderName, landingUrl: io.links(last.id).landingUrl, unsubscribeUrl: io.links(mailId).unsubscribeUrl,
    });
    const sent = await io.send({
      id: mailId, to: address, subject: rendered.subject, html: rendered.html, text: rendered.text, headers: facts.headers ?? {},
      language: posting.language, posting, personId: covered[0], facts,
    });
    if (sent.status === "paused") { result.paused = sent.reason; return true; }
    if (sent.status === "later") { wait(sent.reason); return true; }
    if (sent.status === "blocked") {
      if (sent.reason === DUPLICATE_MAIL) { wait("already"); continue; }
      for (const personId of covered) await io.note(personId, `회사에 다시 묻는 메일을 보내지 못했어요 · ${sent.reason}`);
      wait("blocked");
      continue;
    }
    result.sent += 1;
    result.nudged = (result.nudged ?? 0) + 1;
    sentThisTick += 1;
    left -= 1;
    if (key) day.mailedCompanies.add(key);
    day.mailedAddresses.add(address);
    for (const personId of covered) await io.note(personId, `${NUDGE_NOTE}${posting.companyName} · ${posting.title}`);
  }
  return false;
}

/** Leads one tick looks at, at most (the rest wait for the next tick, newest post first). */
export const SOURCING_LEADS_PER_TICK = 10;

/**
 * The sourcing part of a tick (Shaun 11/23 17:13), after the interest mails: each hiring post not handled yet, newest
 * first, while the company_post channel has room today and the company mails' day cap too. A post gets no mail, and
 * its row says why (agent/companySourcing.ts SOURCING_SKIP), for a Harper customer, a company mailed within 30 days
 * (any company mail to that company or address domain), no Harper member who fits (no mail without candidates), or no
 * address. Otherwise its S0 goes to the poster: the address they wrote in the post, else the paid lookup's (their own
 * work address first), with up to COMPANY_MEMBER_LINES_MAX nameless members, the only ones stored and evaluated if
 * the company joins. One mail per company a day and the other guards hold as for the interest mails.
 */
async function runSourcedMails(
  io: CompanyMailIo, sourcing: CompanySourcingIo, result: CompanyMailTickResult, wait: (reason: string) => void,
): Promise<void> {
  if (result.sent >= COMPANY_MAILS_PER_TICK || !io.timeLeft() || await sourcing.roomLeft() <= 0) return;
  const leads = (await sourcing.leads()).slice(0, SOURCING_LEADS_PER_TICK);
  if (!leads.length) return;
  // Today's mails are in it, the interest mails of this tick too (read after them).
  const recent = [...await sourcing.recentMails()];
  const skip = async (lead: SourcingLead, reason: SourcingSkipReason, detail?: string | null) => {
    await sourcing.skip(lead.personId, reason, detail);
    wait(`sourcing_skip:${reason}`);
  };

  for (const lead of leads) {
    if (result.sent >= COMPANY_MAILS_PER_TICK || !io.timeLeft()) break;
    if (await io.quotaLeft() <= 0) { wait("daily_cap"); break; }
    if (await sourcing.roomLeft() <= 0) { wait("channel_full"); break; }
    const profileCompany = lead.currentCompany?.trim() || null;
    // What is known before the post is read (no model call for these).
    if (profileCompany && await sourcing.customer([profileCompany], null)) { await skip(lead, SOURCING_SKIP.customer); continue; }
    if (profileCompany && await io.blockedCompany?.({ names: [profileCompany] })) { await skip(lead, SOURCING_SKIP.blocked); continue; }
    if (profileCompany && mailedWithin(recent, { names: [profileCompany] })) { await skip(lead, SOURCING_SKIP.recent); continue; }

    // The opening: as read on an earlier tick, else the search's title when the post says it word for word, else one
    // model call (kept on the timeline).
    let opening: SourcedOpening | null = lead.opening;
    const groupTitle = opening ? null : titleFromSearchGroup(lead);
    if (!opening && groupTitle) opening = { companyName: null, title: groupTitle, location: null, requirements: null, website: null };
    if (!opening) {
      try {
        opening = await sourcing.readOpening(lead);
      } catch (error) {
        console.warn("[gtm-agent] sourced opening not read", lead.personId, error instanceof Error ? error.message : String(error));
        wait("sourcing_opening_error");
        continue;
      }
      // Today's cost cap: left for a later tick, not marked.
      if (!opening) { wait("sourcing_cost_cap"); continue; }
      if (opening.title) await sourcing.keepOpening(lead.personId, opening);
    }
    const companyName = opening.companyName?.trim() || profileCompany;
    const title = opening.title?.trim() ?? "";
    if (!title || !companyName) {
      await skip(lead, SOURCING_SKIP.noOpening, title ? "글에 회사 이름이 없어요" : "글에서 뽑는 자리를 찾지 못했어요");
      continue;
    }
    const names = [...new Set([companyName, profileCompany].filter((name): name is string => Boolean(name)))];
    const domain = await sourcing.companyDomain(names, websiteDomain(opening.website, lead.postText));
    if ((names.length > 1 || names[0] !== profileCompany || domain) && await sourcing.customer(names, domain)) {
      await skip(lead, SOURCING_SKIP.customer);
      continue;
    }
    if (await io.blockedCompany?.({ names })) { await skip(lead, SOURCING_SKIP.blocked); continue; }
    if (mailedWithin(recent, { names, domain })) { await skip(lead, SOURCING_SKIP.recent); continue; }
    const language = detectLanguage([title, lead.postText], "ko");
    const posting: CompanyPostingFacts = {
      postingUrl: lead.postUrl, roleId: null, companyName, title, location: opening.location ?? lead.location,
      open: true, outside: true, customer: false, text: sourcedPostingText(opening, lead.postText), companyDomain: domain, language,
    };

    // Members: the interest mails' strong-member search (kept a day on the posting's row). None: no mail.
    const members = await io.members(posting, lead.postAt ?? "1970-01-01T00:00:00.000Z");
    if (!members) { wait("sourcing_members_not_counted"); continue; }
    if (!members.length) { await skip(lead, SOURCING_SKIP.noMembers); continue; }

    // The address: the one the poster wrote in the post, else the paid lookup for them at the company (only when a
    // found address could be confirmed on the company's domain).
    const written = usablePostAddress(lead.email) ?? hiringEmailFromText(lead.postText, domain);
    let address: CompanyAddress;
    if (written) {
      address = { email: written, source: "posting" };
    } else {
      const lookupName = names.find((name) => lookupCanConfirm({ companyName: name, companyDomain: domain }));
      if (!lookupName) { await skip(lead, SOURCING_SKIP.noAddress, "글에 주소가 없고, 회사 도메인을 몰라 찾은 주소를 확인할 수 없어요"); continue; }
      address = await sourcing.address({ ...posting, companyName: lookupName }, lead);
    }
    if ("waiting" in address) { wait("sourcing_address_waiting"); continue; }
    if ("none" in address) { await skip(lead, SOURCING_SKIP.noAddress, address.none); continue; }
    const email = address.email.trim().toLowerCase();
    if (await io.blockedCompany?.({ email })) { await skip(lead, SOURCING_SKIP.blocked); continue; }
    if (mailedWithin(recent, { names, email, domain })) { await skip(lead, SOURCING_SKIP.recent); continue; }
    if (await io.ashleyMailedToday?.(email)) { wait("sourcing_ashley_mailed_today"); continue; }
    if (await io.suppressed(email)) { await skip(lead, SOURCING_SKIP.noAddress, "주소가 연락 받지 않기 목록에 있어요"); continue; }

    // The members' lines, checked against every member's names, employers and schools.
    const tokens = mailTokens([], members);
    const spareMembers = members.slice(0, COMPANY_MEMBER_LINES_MAX + 2);
    const memberHeads = spareMembers.map((member) =>
      safeLineParts({ title: memberTitle(member), years: member.years, location: member.location }, language, tokens));
    let lines: Awaited<ReturnType<typeof checkedLines>>;
    try {
      lines = await checkedLines({
        write: io.writeLines, tokens,
        request: { language, posting: { companyName, title, text: posting.text }, personId: lead.personId },
        candidates: spareMembers.map((member, index) => lineAsk(`M${index + 1}`, memberFactsText(member), memberHeads[index], language)),
      });
    } catch (error) {
      console.warn("[gtm-agent] sourced mail lines not written", error instanceof Error ? error.message : String(error));
      wait("sourcing_lines_error");
      continue;
    }
    const memberLines = spareMembers.flatMap((member, index) => {
      const got = lines.get(`M${index + 1}`);
      if (!got) return [];
      return [{ member, line: { line1: line1From(memberHeads[index], got, language), line2: got.line, interested: false } satisfies CompanyCandidateLine }];
    }).slice(0, COMPANY_MEMBER_LINES_MAX);
    if (!memberLines.length) { await skip(lead, SOURCING_SKIP.noMembers, "맞는 회원을 이름 없이 소개할 줄을 쓰지 못했어요"); continue; }

    // Greeted by name when the mail goes to them: an address they wrote, or a found one that is not a team mailbox.
    const recipientName = address.source === "posting" || !isHiringMailbox(email) ? greetingName(lead.name) : null;
    const visible = memberLines.length;
    const mailId = io.newMailId();
    const links = io.links(mailId);
    const facts: CompanyMailFacts = {
      variant: "S0", visible, previousVisible: null, interestedPersonIds: [], newPersonIds: [], askedPersonIds: [],
      memberIds: memberLines.map((entry) => entry.member.talentId),
      lines: memberLines.map(({ member, line }) => ({ kind: "member" as const, id: member.talentId, line1: line.line1, line2: line.line2 })),
      interestedCards: [], threadRootId: null, headers: null, contactSource: address.source,
      channel: "company_post", sourcedPersonId: lead.personId, recipientName,
    };
    const rendered = renderCompanyMail({
      variant: "S0", language, companyName, postingTitle: title, visible, interested: 0,
      lines: memberLines.map((entry) => entry.line), unnamedInterested: 0, recipientName,
      senderName: io.senderName, landingUrl: links.landingUrl, unsubscribeUrl: links.unsubscribeUrl,
    });
    if (textLeaks(facts.lines.flatMap((line) => [line.line1, line.line2 ?? ""]).join("\n"), tokens).length) {
      await skip(lead, SOURCING_SKIP.noMembers, "회사 메일에 회원의 이름·회사·학교·링크가 들어가 보내지 않았어요");
      continue;
    }

    const sent = await io.send({
      id: mailId, to: email, subject: rendered.subject, html: rendered.html, text: rendered.text, headers: {}, language,
      posting, personId: lead.personId, facts,
    });
    if (sent.status === "paused") { result.paused = sent.reason; break; }
    if (sent.status === "later") { wait(sent.reason); break; }
    if (sent.status === "blocked") { await skip(lead, SOURCING_SKIP.noAddress, `메일을 받지 않는 주소예요 · ${sent.reason}`); continue; }
    result.sent += 1;
    recent.push({ companyName, toEmail: email });
    await io.note(lead.personId, `회사 메일 보냄 (S0) · ${companyName} · ${title} · 보이는 후보 ${visible}명`);
  }
}

/** Company names compared as one key (cardPrivacy.ts normalizeOrgName), for the same-company-same-day rule's tests. */
export const sameCompany = (a: string, b: string) => Boolean(normalizeOrgName(a)) && normalizeOrgName(a) === normalizeOrgName(b);
