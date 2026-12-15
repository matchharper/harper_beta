/**
 * 기회 공유 링크 (client-safe). A Career talent shares one of the opportunities Harper showed them (a public posting or
 * a company) with someone else: /o/<token> shows the recipient the posting without signing in, and signing up from it
 * opens the same posting in the new account's Career workspace.
 *
 * The token is the whole share: the target and who shared it, encrypted and authenticated on the server
 * (token.server.ts). Nothing is stored when a link is made; views, button presses and the sign-ups that follow are
 * kept in `logs` (opportunity_share_*).
 */

export const OPPORTUNITY_SHARE_PATH = "/o";
/** The sign-up source a share page's button records (logs career signup: landingSource). */
export const OPPORTUNITY_SHARE_SOURCE = "opportunity_share";
/** The token on /career/join, so the signup log's landing path names the share. */
export const OPPORTUNITY_SHARE_QUERY = "share";

/** 66 bytes (nonce, payload, tag) as base64url. */
const TOKEN = /^[A-Za-z0-9_-]{88}$/;

export function isOpportunityShareToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

export function opportunitySharePath(token: string) {
  return `${OPPORTUNITY_SHARE_PATH}/${token}`;
}

export type OpportunityShareKind = "role" | "company";

/** What a share opens in Career: a Role (posting page), or a company (company page when it has a directory entry). */
export type OpportunityShareTarget = {
  kind: OpportunityShareKind;
  /** company_roles.role_id, or company_workspace.company_workspace_id for a company. */
  id: string;
  companyDbId: number | null;
};

/** Why a link can't be made or opened. */
export type OpportunityShareRefusal = "not_found" | "internal" | "test_only";

/**
 * Where a signed-in recipient opens the shared opportunity: the posting as a link to one opportunity does (the
 * history panel opens its posting page when it is not one of theirs), or the company's page.
 */
export function opportunityShareCareerHref(target: OpportunityShareTarget | null) {
  if (!target) return "/career";
  if (target.kind === "company") {
    return target.companyDbId ? `/career/history?historyTab=new&company=${target.companyDbId}` : "/career/history";
  }
  return `/career/history?historyTab=new&id=${encodeURIComponent(target.id)}`;
}

/** What the public page reports (opportunity_share_<event> in logs). */
export const OPPORTUNITY_SHARE_PAGE_EVENTS = ["view", "click_cta", "click_posting", "click_homepage"] as const;
export type OpportunitySharePageEvent = (typeof OPPORTUNITY_SHARE_PAGE_EVENTS)[number];

/** The page's state: open, closed (the posting ended) or invalid (the link can't be read, or the target is gone). */
export const OPPORTUNITY_SHARE_PAGE_STATES = ["open", "closed", "invalid"] as const;
export type OpportunitySharePageState = (typeof OPPORTUNITY_SHARE_PAGE_STATES)[number];

/** Which button: sign up (not signed in) or open in Career (signed in). */
export const OPPORTUNITY_SHARE_CTA_BRANCHES = ["signup", "open"] as const;
export type OpportunityShareCtaBranch = (typeof OPPORTUNITY_SHARE_CTA_BRANCHES)[number];
/** Which of the page's buttons: under the title, in the company card beside it, or the site footer's start button. */
export const OPPORTUNITY_SHARE_CTA_PLACES = ["main", "aside", "footer"] as const;
export type OpportunityShareCtaPlace = (typeof OPPORTUNITY_SHARE_CTA_PLACES)[number];

export type OpportunityShareFacts = {
  location: string | null;
  workMode: string | null;
  employmentTypes: string[];
  /** A salary the posting publishes (yearly); Harper's estimate is not shown on a public page. */
  salary: string | null;
};

export type OpportunitySharePageCompany = {
  name: string;
  logoUrl: string | null;
  description: string | null;
  homepageUrl: string | null;
  location: string | null;
  size: string | null;
  foundedYear: number | null;
};

export type OpportunitySharePageRole = {
  title: string;
  facts: OpportunityShareFacts;
  /** The posting summary's sections (회사, 역할, 지원 조건 …) in the page's language. */
  summarySections: { label: string; content: string }[];
  /** Markdown when the posting has no summary. */
  description: string | null;
  postingUrl: string | null;
  postedAt: string | null;
  expiresAt: string | null;
};

/** Everything /o/<token> renders: public facts about the target, never anything about the person who shared it. */
export type OpportunitySharePageData = {
  state: OpportunitySharePageState;
  token: string;
  shareId: string | null;
  target: OpportunityShareTarget | null;
  company: OpportunitySharePageCompany | null;
  role: OpportunitySharePageRole | null;
};
