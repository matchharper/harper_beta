/**
 * The short company card attached to candidates, search results and role results
 * (README 6.2; docs/harper-redesign/implementation-plan-ko.md C-11). It is the card
 * `read_companies` shows: what the company does (the first paragraph of its saved, sourced
 * overview, else its own description), the facts on record (team size and 12-month change with
 * where recent joiners came from, leaders' backgrounds, open roles, dated hiring signals, staff
 * from this person's schools and past companies, size, founding year, location), the company's
 * standing (National Pension enrollment and average reported pay, researched funding, LinkedIn size;
 * companies/standing.ts) and this person's history with the company.
 *
 * Everything is read in batches from what is saved. Nothing is researched here, and a company with
 * nothing saved gets no card.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { CompanyProfileHeadcountMonth } from "@/lib/career/companyProfileTypes";
import type { CompanyFacts } from "./discovery";
import type { CompanyPersonalContext } from "./personalContext";
import { stripSentenceSourceLinks } from "./sourceLinks";
import { NATIONAL_PENSION_LABEL, formatCompanyStanding, formatPensionStanding, formatSchoolMix, readCompanyStanding } from "./standing";

// Formatters import this module for the card's text; the readers load only when cards are read.
type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;

export { NATIONAL_PENSION_LABEL };
/** Where a card's team numbers come from. Said once wherever cards are shown. */
export const COMPANY_CARD_NOTE = "Team numbers come from Harper's career records as of the date shown.";
const OVERVIEW_CHARS = 600;
const DESCRIPTION_CHARS = 300;

export type CompanyCardOptions = {
  userId: string;
  /** Accepted for callers that know the reader's language. The card does not change with it: the model
   * reads the overview in its source language; its sources are listed once where a reader may cite them. */
  locale?: string | null;
  /** Relative dates on the card ("3 months ago") are counted from here. Defaults to now. */
  now?: Date;
  signal?: AbortSignal;
  /** false leaves out the facts on record or this person's history, for a caller that already shows them. */
  facts?: boolean;
  personal?: boolean;
};

export type CompanyCard = {
  companyWorkspaceId: string;
  name: string;
  /** First paragraph of the saved overview (company_datas `summary`), read without its per-sentence source links. */
  overview: string;
  /** The overview paragraph's sources, each URL once, for readers that may cite them. */
  sources: string[];
  /** The workspace's own description, shown when there is no saved overview. */
  description: string;
  /** One line of facts on record, with dated hiring signals. */
  facts: string;
  /** One line of the company's standing: National Pension enrollment and pay, funding, LinkedIn size. */
  standing: string;
  /** One line of the schools LinkedIn shows for its members, as background. */
  schools?: string;
  /** One line of this person's history with the company. */
  personal: string;
  site: string;
  /** Labels of the research saved for the company. */
  topics: string[];
};

const clip = (value: unknown, size: number) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
};

/** One line from the monthly enrollment table without pay: latest count, the first month's, and joins and leaves in between. */
export function formatNationalPension(months: readonly CompanyProfileHeadcountMonth[]) {
  if (!months.length) return "";
  const first = months[0], last = months[months.length - 1];
  const total = (pick: (month: CompanyProfileHeadcountMonth) => number | null) => {
    const values = months.map(pick).filter((value): value is number => value !== null);
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
  };
  return formatPensionStanding({
    month: last.month, members: last.members,
    firstMonth: months.length > 1 ? { month: first.month, members: first.members } : undefined,
    joined: total(month => month.hires), left: total(month => month.leaves),
  }, months.length);
}

const SOURCE_URL = /\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/g;
const MAX_SOURCES = 6;

/**
 * The overview's first paragraph and its sources. The saved overview cites a source after each claim, the same
 * URL often several times; in a card those links took about a seventh of a search result and were never what
 * Harper cited (2026-11-26 audit). The card reads without them, and its sources are listed once for the readers
 * that show them.
 */
function overviewParts(summary: string | undefined) {
  const paragraph = summary?.trim().split(/\n\s*\n/, 1)[0] ?? "";
  if (!paragraph) return { overview: "", sources: [] };
  const sources = [...new Set([...paragraph.matchAll(SOURCE_URL)].map(match => match[1]))].slice(0, MAX_SOURCES);
  return { overview: clip(stripSentenceSourceLinks(paragraph), OVERVIEW_CHARS), sources };
}

/**
 * Each company's card parts, keyed by the requested workspace. A company Harper knows nothing
 * about is left out. A part whose read fails is left empty; the others still arrive.
 */
export async function readCompanyCards(admin: TalentAdminClient, companyWorkspaceIds: readonly string[],
  options: CompanyCardOptions): Promise<Map<string, CompanyCard>> {
  const ids = [...new Set(companyWorkspaceIds.filter((id): id is string => typeof id === "string" && Boolean(id)))];
  const cards = new Map<string, CompanyCard>();
  if (!ids.length) return cards;
  const [{ formatCompanyFacts, readCompanyFacts }, { formatCompanyPersonalContext, readCompanyPersonalContext }, { readCompanyBundles }] =
    await Promise.all([import("./discovery"), import("./personalContext"), import("../resources/companyData")]);
  const settle = <T,>(work: () => Promise<T>, empty: T, part: string) => work().catch((error: unknown) => {
    options.signal?.throwIfAborted();
    console.warn(`[career/company-card] ${part} unavailable`, error instanceof Error ? error.message : String(error));
    return empty;
  });
  const workspaceRead = settle(async () => {
    const { data, error } = await db(admin, "company_workspace")
      .select("company_workspace_id,company_name,company_description,homepage_url,company_db_id").in("company_workspace_id", ids);
    if (error) throw new Error(error.message);
    return (data ?? []) as Row[];
  }, [] as Row[], "workspaces");
  // The overview and the saved enrollment table, in one read.
  const bundleRead = settle(() => readCompanyBundles(admin, ids, [NATIONAL_PENSION_LABEL]), [], "saved research");
  // The standing reuses those two reads and does not wait for the facts or the history.
  const standingRead = Promise.all([workspaceRead, bundleRead]).then(([workspaces, bundles]) => {
    const bundleOf = new Map(bundles.map(bundle => [bundle.requestedId ?? bundle.companyRef.id, bundle]));
    const pensionTables = new Map(ids.flatMap(id => {
      const row = bundleOf.get(id)?.items.find(item => item.label === NATIONAL_PENSION_LABEL);
      return row ? [[id, row.content] as const] : [];
    }));
    return settle(() => readCompanyStanding(admin, ids, { pensionTables, workspaces, signal: options.signal }), new Map(), "standing");
  });
  const [workspaces, bundles, facts, personal, standingOf] = await Promise.all([
    workspaceRead,
    bundleRead,
    options.facts === false ? new Map<string, CompanyFacts>()
      : settle(() => readCompanyFacts(admin, ids, { userId: options.userId, signal: options.signal }), new Map<string, CompanyFacts>(), "facts"),
    options.personal === false ? new Map<string, CompanyPersonalContext>()
      : settle(() => readCompanyPersonalContext(admin, options.userId, ids), new Map<string, CompanyPersonalContext>(), "personal context"),
    standingRead,
  ]);
  const workspaceOf = new Map(workspaces.map(row => [String(row.company_workspace_id), row]));
  const bundleOf = new Map(bundles.map(bundle => [bundle.requestedId ?? bundle.companyRef.id, bundle]));
  const now = options.now ?? new Date();
  for (const id of ids) {
    const row = workspaceOf.get(id), bundle = bundleOf.get(id);
    const factLine = formatCompanyFacts(facts.get(id), { now, pensionOnRecord: Boolean(standingOf.get(id)?.pension) });
    const personalLine = formatCompanyPersonalContext(personal.get(id));
    if (!row && !bundle && !factLine && !personalLine) continue;
    cards.set(id, {
      companyWorkspaceId: id,
      name: String(row?.company_name ?? bundle?.name ?? "").trim(),
      ...overviewParts(bundle?.summary?.content),
      description: clip(row?.company_description, DESCRIPTION_CHARS),
      facts: factLine,
      standing: formatCompanyStanding(standingOf.get(id)),
      schools: formatSchoolMix(standingOf.get(id)?.schools),
      personal: personalLine,
      site: String(row?.homepage_url || bundle?.website || "").trim(),
      topics: (bundle?.labels ?? []).map(label => label.label),
    });
  }
  return cards;
}

/**
 * The card as lines: what the company does, the facts on record, its standing and this person's history. savedOverview=false leaves out the overview paragraph, for a caller that
 * shows the whole overview with its sources.
 */
export function formatCompanyCard(card: CompanyCard, options: { savedOverview?: boolean; sources?: boolean } = {}) {
  const shownOverview = options.savedOverview !== false && Boolean(card.overview);
  const about = options.savedOverview === false ? (card.overview ? "" : card.description) : card.overview || card.description;
  // A reader that may cite the overview gets its sources once; lists and receipts leave them out.
  const sources = shownOverview && options.sources !== false && card.sources.length ? `Sources: ${card.sources.join(" · ")}` : "";
  return [about, sources, card.facts, card.standing, card.schools, card.personal].filter(Boolean).join("\n");
}

/** Lines indented under the item they belong to. */
export function indentLines(text: string, indent = "  ") {
  return text ? text.split("\n").map(line => indent + line).join("\n") : "";
}

/** company_workspace_id → card text for lists, receipts and run inputs (without the sources line). Companies without a card are left out, never researched here. */
export async function renderCompanyCards(
  admin: TalentAdminClient,
  companyWorkspaceIds: readonly string[],
  options: CompanyCardOptions,
): Promise<Map<string, string>> {
  const cards = new Map<string, string>();
  for (const [id, card] of await readCompanyCards(admin, companyWorkspaceIds, options)) {
    const text = formatCompanyCard(card, { sources: false });
    if (text) cards.set(id, text);
  }
  return cards;
}
