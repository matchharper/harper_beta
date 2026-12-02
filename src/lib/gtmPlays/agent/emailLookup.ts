/**
 * #5 email lookup: a person the agent may not mail yet (a person found by a post without an address; since 12/1 never
 * an applicant: see needsEmailLookup) gets one paid Exa Agent run that asks for an address a source ties to this same
 * person. The agent then reads the source page itself and uses the address only when it
 * is on that page near the person's name or handle, the page shows the person's name with an employer or school (or
 * is the person's own page), the page lists no other person's address (unless it is the person's own page), and it
 * is an address the agent may mail (mailRules.ts). GitHub addresses are never used. The rules and the prompt are the
 * worker's (harper_worker opp/external_sourcing/contacts.py). Pure, so the run, the screen and the tests agree.
 */
import {
  addressCheckFailure, agentMailableAddress, handleCore, handleDomainAddress, handleLatinName, isPlatformRoot, nameOnPage, onPage,
  onlyPersonalMailbox, ownDomainAddress, pageForm, personMailable, profileHandles, siteNameIsHandle, type WorkAddressRule,
} from "./mailRules";
import { applicantListCompany } from "./applicantList";
import { isCustomerProfilePerson } from "./customerRoles";
import { cleanEmail } from "./people";
import { nameHandle, realName } from "./profile";
import { readPage } from "./signals";
import type {
  AgentEmailLookup, AgentEmailLookupCheck, AgentEmailLookupReason, AgentExcludeReason, AgentPerson, AgentSettings,
} from "./types";

/** The company contact lookup's effort (agent/companyMail.ts); a person's is emailLookupEffort. */
export const EMAIL_LOOKUP_EFFORT = "medium" as const;
/** Exa pricing (2026-10-30): a medium run, plus each email it returns; a source page read. */
export const EMAIL_LOOKUP_RUN_USD = 0.1;
export const EMAIL_LOOKUP_EMAIL_USD = 0.02;
export const EMAIL_LOOKUP_PAGE_USD = 0.001;
/** What one lookup is expected to cost at most (a medium run): kept aside from today's cap while it runs. */
export const EMAIL_LOOKUP_ESTIMATE_USD = EMAIL_LOOKUP_RUN_USD + EMAIL_LOOKUP_EMAIL_USD;

/**
 * A person's Exa run effort (12/1, Shaun: 비용 최적화 "모두 진행"). Exa's price list has low at $0.025 a run against
 * medium's $0.10, and Exa's guide suggests low when cost matters more than completeness. Until the two are compared on
 * what they find, half the people get low (by the last digit of their id); the lookup keeps its effort
 * (AgentEmailLookup.effort), so the hit rates can be read per effort (AGENTS.md 12/1).
 */
export type EmailLookupEffort = "low" | "medium";
export const EMAIL_LOOKUP_RUN_USD_BY_EFFORT: Readonly<Record<EmailLookupEffort, number>> = { low: 0.025, medium: EMAIL_LOOKUP_RUN_USD };

export function emailLookupEffort(personId: string): EmailLookupEffort {
  const digit = parseInt(String(personId).replace(/[^0-9a-f]/gi, "").slice(-1) || "0", 16);
  return digit % 2 === 1 ? "low" : "medium";
}

/** What one lookup at this effort is expected to cost: its run, and an email it may return. */
export const emailLookupEstimateUsd = (effort: EmailLookupEffort = "medium") =>
  EMAIL_LOOKUP_RUN_USD_BY_EFFORT[effort] + EMAIL_LOOKUP_EMAIL_USD;
/** A lookup still running after this is given up (it ends as nothing found: the person is excluded lookup_not_found). */
export const EMAIL_LOOKUP_TIMEOUT_MS = 15 * 60_000;
/** How much of the source page is read for the checks. */
export const EMAIL_LOOKUP_PAGE_CHARS = 20_000;

/** The Exa Agent run's structured output. */
export const EMAIL_LOOKUP_SCHEMA = {
  type: "object",
  properties: {
    email: {
      type: ["string", "null"], format: "email",
      description: "An email address of this exact person, or null when no source ties one to them.",
    },
    email_kind: { type: "string", enum: ["work", "personal", "unknown", "none"] },
    source_url: { type: ["string", "null"], description: "The page where the address appears and shows it belongs to this person." },
    same_person_basis: { type: "string", description: "What on the source matches the person (name + company/school, or their own site)." },
  },
  required: ["email", "email_kind", "source_url", "same_person_basis"],
} as const;

export const EMAIL_LOOKUP_SYSTEM_PROMPT = [
  "Find a contact email for one specific professional so a recruiter can reach them about a job.",
  "Return an email only if a source ties it to this same person (their name plus at least one matching employer or school, or a page that is the person's own: their site, blog, portfolio or profile).",
  "Prefer an address the person published themselves (personal site, blog, portfolio, résumé, paper, talk page). A personal mailbox (Gmail, Naver, Daum, Kakao, Outlook, iCloud, Proton and the like) is more useful than a work address.",
  "Never invent or pattern-guess an address. Do not use GitHub commit or profile emails.",
  "source_url must be the page where the address appears next to this person's name (not a list of several people's addresses, and not someone else's comment). If not found, return email null and email_kind none.",
].join(" ");

export type EmailLookupPerson = Pick<AgentPerson, "name" | "profileUrl" | "contactUrl" | "headline" | "currentCompany" | "location"> &
  Partial<Pick<AgentPerson, "profileText">>;

/** How much of the person's page (career, education, what they built) goes into the query. */
const LOOKUP_BACKGROUND_CHARS = 1_200;

export type EmailLookupKind = NonNullable<AgentEmailLookup["emailKind"]>;

/** What the Exa Agent run returned, cleaned (email lower-cased or null, source as an http(s) URL or null). */
export type EmailLookupFound = { email: string | null; emailKind: EmailLookupKind; sourceUrl: string | null; samePersonBasis: string };

/** One look at a lookup (emailLookup.server.ts checkEmailLookup). */
export type EmailLookupCheck =
  | { state: "running" }
  | EmailLookupDone;

export type EmailLookupDone = {
  state: "done";
  /** The address the run returned (whether or not it passed the checks); null when none. */
  email: string | null;
  emailKind: EmailLookupKind | null;
  sourceUrl: string | null;
  verified: boolean;
  costUsd: number;
  /** Why the address did not pass the checks, or why there is none; null when verified. */
  reason: AgentEmailLookupReason | null;
  /** For other_person: which check failed. */
  failedCheck?: AgentEmailLookupCheck | null;
};

const dash = (value: string | null | undefined) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || "-";

/**
 * The run's query: who the person is and what to find. Like the company-side lookup (which sends up to 8 career and
 * education lines), it carries the person's background: the text of the page the agent read about them (their
 * profile or post), so the run can tell this person from others with the same name or handle (Shaun 11/18: the
 * company side finds 60-70%; the agent's runs had only a name or handle and a one-line headline).
 */
export function emailLookupQuery(person: EmailLookupPerson): string {
  const background = String(person.profileText ?? "").replace(/\s+/g, " ").trim().slice(0, LOOKUP_BACKGROUND_CHARS);
  return [
    `Person: ${dash(person.name)}`,
    `Profile: ${dash(person.profileUrl)}`,
    `Own link: ${dash(person.contactUrl)}`,
    `Location: ${dash(person.location)}`,
    `Current: ${dash(person.headline)} at ${dash(person.currentCompany)}`,
    `Background (from their own page; employers, schools, projects): ${background || "-"}`,
    "Task: find this person's email address (personal preferred) and the page that shows it.",
  ].join("\n");
}

/**
 * Whether the person gets a lookup (always, no setting: Shaun 11/17): none was started yet, there is a page to start
 * from (a profile or a link the person wrote) and no address the agent may mail (an address from their post counts
 * only on the domain of the page they were found on, signalUrl). Never an applicant (a company's own applicant list,
 * Shaun 11/19; the LinkedIn export, 12/1): this is the Exa run; an applicant without an address gets treg alone since
 * 12/2 (vendorEmail.ts applicantVendorLookup).
 */
export function needsEmailLookup(
  person: Pick<AgentPerson, "emailLookup" | "profileUrl" | "contactUrl" | "email" | "emailSource" | "signalUrl" | "source">
    & Partial<Pick<AgentPerson, "currentCompany" | "method">>,
  /** 회사 주소 쓰기 (settings.signals.workAddresses): an address on their current company's domain needs no lookup. */
  workAddresses = false,
): boolean {
  // One lookup a person. Only treg's profile read so far (vendorFirst, no email find yet): the paid lookups may still
  // look. Once treg's email find gave nothing usable, no Exa run follows (12/1, Shaun: 비용 더 줄이기): an address Exa
  // found on top of treg's cost about $0.47 each. Exa runs only for a person treg cannot be asked about.
  const lookup = person.emailLookup;
  if (lookup && !(lookup.vendorFirst && !lookup.vendor)) return false;
  if (applicantListCompany(person.source)) return false;
  // An applicant comes with the address they gave or none (12/1, Shaun): the LinkedIn export's 1,011 applicants (11/23)
  // got 135 Exa runs ($14) for 8 addresses and no sign-up. Since 12/2 treg alone may look for one (vendorEmail.ts
  // applicantVendorLookup), never the Exa run.
  if (person.method === "applicant") return false;
  if (!person.profileUrl?.trim() && !person.contactUrl?.trim()) return false;
  return !personMailable(person, workAddresses);
}

/** The run's structured output, cleaned; anything missing or malformed reads as "no address". */
export function parseLookupOutput(structured: unknown): EmailLookupFound {
  const value = structured && typeof structured === "object" ? structured as Record<string, unknown> : {};
  const kind = String(value.email_kind ?? "");
  const source = String(value.source_url ?? "").trim();
  return {
    email: cleanEmail(typeof value.email === "string" ? value.email : null),
    emailKind: kind === "work" || kind === "personal" || kind === "unknown" ? kind : "none",
    sourceUrl: /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(source) ? source : null,
    samePersonBasis: String(value.same_person_basis ?? "").slice(0, 1_000),
  };
}

/** A run's cost: what Exa reports, else the price list (the effort's run, plus $0.02 when it returns an email). */
export function lookupRunCostUsd(
  run: { costDollars?: unknown; output?: { structured?: unknown } | null }, effort: EmailLookupEffort = "medium",
): number {
  const cost = run.costDollars;
  if (typeof cost === "number" && Number.isFinite(cost)) return cost;
  if (cost && typeof cost === "object") {
    for (const key of ["total", "totalDollars", "total_dollars"]) {
      const value = (cost as Record<string, unknown>)[key];
      if (typeof value === "number" && Number.isFinite(value)) return value;
    }
  }
  return EMAIL_LOOKUP_RUN_USD_BY_EFFORT[effort] + (parseLookupOutput(run.output?.structured).email ? EMAIL_LOOKUP_EMAIL_USD : 0);
}

/** Lower-cased host without "www." ("" when the URL has none). */
export function lookupSourceHost(url: string | null | undefined): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(String(url ?? "").trim());
  return match ? match[1].toLowerCase().replace(/^www\./, "") : "";
}

const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Never used as a source: personal social media and sites that resell people data (the worker's list). */
export const LOOKUP_BLOCKED_SOURCES = [
  "facebook.com", "instagram.com", "tiktok.com", "rocketreach.co", "zoominfo.com", "contactout.com", "signalhire.com",
  "apollo.io", "lusha.com", "spokeo.com", "peoplelooker.com", "theorg.com",
] as const;

const isGithubHost = (host: string) => onDomain(host, "github.com") || host.endsWith("githubusercontent.com");
const isGithubAddress = (email: string) => email.endsWith("noreply.github.com") || onDomain(email.slice(email.lastIndexOf("@") + 1), "github.com");

/**
 * Why the returned address cannot be used before its page is read (no address, a GitHub address or page, no source
 * page, a blocked source), or null when the page is worth reading.
 */
export function lookupSourceProblem(found: Pick<EmailLookupFound, "email" | "sourceUrl">): AgentEmailLookupReason | null {
  if (!found.email) return "not_found";
  const host = lookupSourceHost(found.sourceUrl);
  if (isGithubAddress(found.email) || (host && isGithubHost(host))) return "github";
  if (!found.sourceUrl || !host) return "no_source";
  if (LOOKUP_BLOCKED_SOURCES.some((domain) => onDomain(host, domain))) return "vendor_source";
  return null;
}

/** Employers and schools the agent knows for the person: the current company, and "at X" / "@ X" / "ex-X" in the headline. */
export function lookupOrgNames(person: Pick<AgentPerson, "currentCompany" | "headline">): string[] {
  const names = [person.currentCompany ?? ""];
  const marker = /(?:^|\s)(?:(?:at|formerly|former|ex)\s+|@\s*|ex-)([^|·•,/()\n@]+)/gi;
  for (const match of String(person.headline ?? "").matchAll(marker)) names.push(match[1].split(/\s[-–—]\s/)[0]);
  return [...new Set(names.map((name) => pageForm(name).slice(0, 80)).filter((name) => name.length >= 2))];
}

/** host/path without scheme, "www.", query, fragment or trailing slash. */
const urlKey = (url: string | null | undefined) => String(url ?? "").trim().toLowerCase()
  .replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");

/**
 * The source page is the person's own: under their profile or a link they wrote (their site, blog, portfolio). A bare
 * link to a whole platform (medium.com, blog.naver.com) is everyone's page and proves nothing.
 */
function ownPage(sourceUrl: string, person: Pick<AgentPerson, "profileUrl" | "contactUrl">): boolean {
  const source = urlKey(sourceUrl);
  return [person.profileUrl, person.contactUrl].some((url) => {
    const own = urlKey(url);
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/.test(own)) return false;
    if (!own.includes("/") && isPlatformRoot(own)) return false;
    return source === own || source.startsWith(`${own}/`);
  });
}

/**
 * The source page is a LinkedIn post the person wrote: its address names their profile as the author
 * (linkedin.com/posts/<their handle>_…, signals.ts readPage), so it is theirs like the profile itself (11/26: 19 of
 * 22 people's own LinkedIn posts opened had their own personal address on them).
 */
function ownLinkedInPost(sourceUrl: string, person: Pick<AgentPerson, "profileUrl" | "contactUrl">): boolean {
  const page = readPage(sourceUrl);
  if (page.source !== "linkedin" || page.kind !== "post" || !page.author) return false;
  const author = urlKey(page.author);
  return [person.profileUrl, person.contactUrl].some((url) => urlKey(url) === author);
}

/**
 * The person's name as a page in English writes it. A name the agent knows only in Korean (or not at all) is written in
 * Latin letters on an English page: the one their handle spells (linkedin.com/in/haneul-kim-1a2b → "haneul kim") counts
 * as their name too. A Latin name stays the only one (a handle never overrides it).
 */
export function personNames(person: Pick<AgentPerson, "name" | "profileUrl" | "contactUrl">): string[] {
  const name = realName(person.name);
  const latin = /[a-z]/i.test(name ?? "") ? [] : profileHandles([person.profileUrl, person.contactUrl]).map(handleLatinName);
  return [...new Set([name, ...latin].filter((item): item is string => Boolean(item)))];
}

/**
 * What the agent itself could confirm about the returned address: it is on the source page near the person's name or
 * handle (mailRules.ts addressIsPersons), the page lists no other person's address unless it is the person's own (under
 * their profile or a link they wrote, or the address is on the page's own domain), and the page (without the address)
 * shows the person's name plus a known employer or school, or is the person's own page.
 */
export function verifyLookup(
  person: Pick<AgentPerson, "name" | "currentCompany" | "headline" | "profileUrl" | "contactUrl">,
  found: Pick<EmailLookupFound, "email" | "sourceUrl">,
  pageText: string | null | undefined,
): { verified: boolean; reason: AgentEmailLookupReason | null; sourceHost: string | null; failedCheck: AgentEmailLookupCheck | null } {
  const sourceHost = lookupSourceHost(found.sourceUrl) || null;
  const fail = (reason: AgentEmailLookupReason, failedCheck: AgentEmailLookupCheck | null = null) =>
    ({ verified: false, reason, sourceHost, failedCheck });
  const problem = lookupSourceProblem(found);
  if (problem) return fail(problem);
  const email = found.email as string;
  const page = pageForm(pageText);
  if (!page) return fail("page_unreadable");
  if (!page.includes(email)) return fail("not_on_page");
  const sourceUrl = found.sourceUrl as string;
  const profileOwn = profileHandles([person.profileUrl, person.contactUrl]);
  // The person's own page (11/18 evaluation: 0 of 8 correct addresses were used): under their profile or a link they
  // wrote; a site named after their handle (janedoe.dev, jane.github.io for linkedin.com/in/jane-doe-1a2b); or a page
  // that links to their own profile and shows no other address (a portfolio that links back to their LinkedIn).
  const sourceSites = profileHandles([sourceUrl]);
  const single = distinctAddresses(page) <= 1;
  const linksBack = single && profileOwn.some((handle) => handle.length >= 4 && profileLinkOnPage(page, handle));
  // A LinkedIn post they wrote is theirs as long as no other personal mailbox is on it (others comment there).
  const ownPost = ownLinkedInPost(sourceUrl, person) && onlyPersonalMailbox(page, email);
  // An address on a domain named after their handle (i_am@janedoe.dev) makes the page theirs too.
  const own = ownPage(sourceUrl, person) || ownPost || sourceSites.some((site) => siteNameIsHandle(site, profileOwn)) || linksBack
    || handleDomainAddress(email, profileOwn);
  // The only address on the page, spelled as their handle (janedoe9@gmail.com for linkedin.com/in/janedoe9-dev): theirs,
  // whatever name the page shows (an HN comment under another user name).
  if (single && addressSpellsHandle(email, profileOwn)) return { verified: true, reason: null, sourceHost, failedCheck: null };
  // A person known only by a handle ("@jane": profile.ts) is checked by it like their pages' handles; an own site's
  // name counts as one of their handles there.
  const handles = [...new Set([
    ...profileOwn, ...(own ? sourceSites.filter((site) => siteNameIsHandle(site, profileOwn)) : []),
    ...[nameHandle(person.name)].filter((item): item is string => Boolean(item)),
  ])];
  const names = personNames(person);
  // Near the person's name or handle, and no other person's address on a page that is not theirs (a team or speakers
  // page, a comment thread): the address is someone else's otherwise.
  const failure = addressCheckFailure({
    email, text: page, names, handles, ownPage: own || ownDomainAddress(email, [sourceUrl]),
  });
  if (failure === "other_addresses" || failure === "not_near" || failure === "other_name_near") return fail("other_person", failure);
  if (failure) return fail("not_on_page");
  // The address itself must not count as the name or the employer. On the person's own page their handle stands in
  // for a name they never wrote there (Shaun 11/18: a real name is not needed).
  const rest = page.split(email).join(" ");
  const named = names.some((item) => nameOnPage(item, rest)) || (own && handles.some((handle) => onPage(rest, handle.toLowerCase())));
  if (!named) return fail("other_person", "name_missing");
  if (!own && !lookupOrgNames(person).some((org) => onPage(rest, org))) return fail("other_person", "no_org_not_own");
  return { verified: true, reason: null, sourceHost, failedCheck: null };
}

/**
 * Whether the page links to the person's LinkedIn by their handle: "linkedin.com/in/<handle>", or a link label such as
 * "LinkedIn/<handle>" or "LinkedIn: <handle>" (a portfolio's contact row).
 */
function profileLinkOnPage(page: string, handle: string): boolean {
  const escaped = handle.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`linkedin(?:\\.com)?[^a-z0-9]{0,3}(?:in/)?${escaped}(?![a-z0-9-])`).test(page);
}

/**
 * The address's name part is one of the person's handles (the whole handle, or the first part of a hyphenated one),
 * and that handle is unlikely to be anyone else's: 10 characters or more, or 6 or more with a digit (quietfox7). A
 * shorter word handle is often a name or a word two people share (11/18 evaluation: skyward@skyward.com was another
 * person's blog), so it goes through the usual checks.
 */
function addressSpellsHandle(email: string, handles: readonly string[]): boolean {
  const local = email.split("@")[0].toLowerCase().replace(/[^a-z0-9]/g, "");
  const distinctive = (token: string) => token.length >= 10 || (token.length >= 6 && /\d/.test(token));
  return distinctive(local) && handles.some((handle) => {
    const first = handle.toLowerCase().split(/[-_.]+/)[0].replace(/[^a-z0-9]/g, "");
    return local === first || local === handleCore(handle);
  });
}

/** How many different email addresses a page shows. */
function distinctAddresses(page: string): number {
  return new Set(page.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []).size;
}

/** Whether a lookup still running has run out of time. */
export function lookupTimedOut(lookup: Pick<AgentEmailLookup, "startedAt">, now: Date): boolean {
  const started = Date.parse(lookup.startedAt);
  return !Number.isFinite(started) || now.getTime() - started >= EMAIL_LOOKUP_TIMEOUT_MS;
}

/** The result of a lookup that gave nothing (timed out, failed, could not start). */
export function emptyLookup(reason: AgentEmailLookupReason, costUsd: number): EmailLookupDone {
  return { state: "done", email: null, emailKind: null, sourceUrl: null, verified: false, costUsd, reason };
}

/** Plain Korean for the timeline and /ops #5. */
export const LOOKUP_REASON_LABEL: Record<AgentEmailLookupReason, string> = {
  not_found: "공개된 주소가 없어요",
  github: "GitHub 주소라 쓰지 않아요",
  vendor_source: "연락처 판매 사이트·SNS에서 나온 주소라 쓰지 않아요",
  no_source: "주소가 나온 페이지가 없어요",
  page_unreadable: "주소가 나온 페이지를 읽지 못했어요",
  not_on_page: "그 페이지에 주소가 없어요",
  other_person: "그 페이지가 같은 사람인지 확인되지 않아요",
  work_address: "개인 메일(gmail 등)도, 지금 회사 주소도 아닌 주소만 찾았어요",
  timeout: "15분 안에 끝나지 않았어요",
  failed: "찾기가 실패했어요",
  start_failed: "찾기를 시작하지 못했어요",
};

/** Plain Korean for which check an other_person address failed (the timeline note and /ops #5). */
export const LOOKUP_CHECK_LABEL: Record<AgentEmailLookupCheck, string> = {
  other_addresses: "본인 페이지가 아닌데 다른 사람 주소도 있음",
  not_near: "이름·아이디 옆에 주소가 없음",
  other_name_near: "주소 옆에 다른 사람 이름이 있음",
  name_missing: "페이지에 이름이 없음",
  no_org_not_own: "아는 회사·학교가 페이지에 없고 본인 페이지도 아님",
};

/**
 * A finished lookup as the person keeps it: the lookup record, the address to use (verified and one the agent may
 * mail, else null) and the timeline line. The address itself is kept only when it is used.
 */
export function settleEmailLookup(
  lookup: AgentEmailLookup,
  done: EmailLookupDone,
  now: Date,
  /** The person's handles (their profile and own links): an address on a domain named after one is theirs. */
  ownHandles: readonly string[] = [],
  /** Whether and for whom a work address may be used (mailRules.ts workAddressRule); none: never. */
  work?: WorkAddressRule,
): { emailLookup: AgentEmailLookup; email: string | null; note: string } {
  const email = done.verified && done.email && agentMailableAddress(done.email, "lookup", [], ownHandles, work) ? done.email : null;
  const reason: AgentEmailLookupReason | null = email ? null : done.verified ? "work_address" : (done.reason ?? "not_found");
  const host = lookupSourceHost(done.sourceUrl);
  const failedCheck = reason === "other_person" ? done.failedCheck ?? null : null;
  return {
    emailLookup: {
      ...lookup, state: "done", finishedAt: now.toISOString(), costUsd: Math.round(done.costUsd * 1_000_000) / 1_000_000,
      verified: done.verified, used: Boolean(email), emailKind: done.emailKind, sourceUrl: done.sourceUrl, reason,
      ...(failedCheck ? { failedCheck } : {}),
    },
    email,
    note: email ? `이메일 찾음 · ${host || "출처"}`
      : `이메일 못 찾음 · ${LOOKUP_REASON_LABEL[reason ?? "not_found"]}${failedCheck ? ` · ${LOOKUP_CHECK_LABEL[failedCheck]}` : ""}`,
  };
}

/**
 * Why a person without an address the agent may mail is excluded, so Ops sees it on 수치 and the log (the same people
 * as before, only the reason finer):
 *   no_lookup_source     found by a search, no lookup: no profile or own link to look an address up from
 *   lookup_other_person  the paid lookup's address is on a page that is not shown to be the person's
 *   lookup_not_found     any other paid lookup that ended without an address the agent may use (nothing found, a
 *                        GitHub or company-only address, a run that failed or timed out …)
 *   no_email             the rest: an applicant file row without an address, a lookup that never started
 * `lookup` is the person's lookup as it ended (runId null: it never started), or null when none was started.
 */
export function noEmailReason(
  person: Pick<AgentPerson, "method" | "profileUrl" | "contactUrl">,
  lookup: (Pick<AgentEmailLookup, "runId" | "reason"> & Partial<Pick<AgentEmailLookup, "vendor">>) | null | undefined,
): AgentExcludeReason {
  if (lookup) {
    // treg's email find looked (12/1: no Exa run after it) and found nothing usable.
    if (!lookup.runId && lookup.vendor) return "lookup_not_found";
    if (!lookup.runId || lookup.reason === "start_failed") return "no_email";
    return lookup.reason === "other_person" ? "lookup_other_person" : "lookup_not_found";
  }
  if (person.method !== "applicant" && !person.profileUrl?.trim() && !person.contactUrl?.trim()) return "no_lookup_source";
  return "no_email";
}

/**
 * Who a paid lookup is spent on (Shaun 11/18), for a person who already has a fitting posting and no address: an
 * applicant always (they applied to Harper's posting, so who they are is clear); a person found by a search only when
 * their job-seeking signal is clear (signal score LOOKUP_MIN_SIGNAL_SCORE or more). No count of its own a day (Shaun
 * 11/18: the address is the bottleneck, and the daily cost cap already bounds it). At most one lookup a person
 * (needsEmailLookup).
 */
export const LOOKUP_MIN_SIGNAL_SCORE = 70;

export function lookupAllowance(
  person: Pick<AgentPerson, "method" | "signalScore"> & Partial<Pick<AgentPerson, "source" | "searchGroup">>,
): "go" | "skip" {
  if (person.method === "applicant") return "go";
  // The customer Roles' LinkedIn profile path (Shaun 12/1): the fit to a named customer Role is why they are written to,
  // not a job-seeking signal (they have none); its intake a day bounds it (agent/customerRoles.ts).
  if (isCustomerProfilePerson(person)) return "go";
  return (person.signalScore ?? 0) < LOOKUP_MIN_SIGNAL_SCORE ? "skip" : "go";
}
