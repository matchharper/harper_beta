/**
 * The short company card attached to candidates, search results and role results
 * (README 6.2; docs/harper-redesign/implementation-plan-ko.md C-11). It is the card
 * `read_companies` shows: what the company does (the first paragraph of its saved, sourced
 * overview, else its own description), the facts on record (where recent joiners came from,
 * leaders' backgrounds, open roles, founding year, location), its dated hiring signals, the company's
 * standing (one headcount with its 12-month change, average pay, researched funding;
 * companies/standing.ts) and this person's history with the company. Search results show the facts
 * on their option lines without the hiring signals (2026-12-02), so their cards leave both out. A read about acting
 * on the company (read_companies, get_role_context, a turn about it) also carries the people found to contact there
 * (contacts.ts); lists, searches and scheduled runs do not.
 *
 * Everything is read in batches from what is saved. Nothing is researched here, and a company with
 * nothing saved gets no card.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { CompanyFacts } from "./discovery";
import type { CompanyPersonalContext } from "./personalContext";
import type { CompanySignals } from "./signals";
import { stripSentenceSourceLinks } from "./sourceLinks";
import { NATIONAL_PENSION_LABEL, formatCompanyStanding, formatSchoolMix, readCompanyStanding, type CompanyStanding } from "./standing";

// Formatters import this module for the card's text; the readers load only when cards are read.
type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;

export { NATIONAL_PENSION_LABEL };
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
  /** false leaves out the facts on record and hiring signals, or this person's history, for a caller that already shows them. */
  facts?: boolean;
  personal?: boolean;
  /** true adds the people found to contact at the company with their addresses, for a read about acting on it. */
  contacts?: boolean;
  /** Hiring signals a caller has just checked and is still saving, by requested workspace; they stand in for the saved ones. */
  signals?: ReadonlyMap<string, CompanySignals>;
  /** What the caller already read of these companies; only the rest is read. */
  known?: Partial<KnownCompanies>;
};

type CompanyBundle = Awaited<ReturnType<typeof import("../resources/companyData").readCompanyBundles>>[number];

/**
 * What a search read of its companies while judging them (matching/evaluationInput.ts), for the result that shows
 * the same companies. A company is in a map once its read succeeded; its value is undefined when nothing is saved.
 */
export type KnownCompanies = {
  bundles: ReadonlyMap<string, CompanyBundle | undefined>;
  standing: ReadonlyMap<string, CompanyStanding | undefined>;
  personal: ReadonlyMap<string, CompanyPersonalContext | undefined>;
  facts: ReadonlyMap<string, CompanyFacts | undefined>;
};

/** The values `known` holds for these companies, with a read of the rest. */
export async function withKnown<T>(ids: readonly string[], known: ReadonlyMap<string, T | undefined> | undefined,
  read: (ids: string[]) => Promise<ReadonlyMap<string, T>>): Promise<Map<string, T>> {
  const values = new Map<string, T>();
  const rest: string[] = [];
  for (const id of ids) {
    if (!known?.has(id)) { rest.push(id); continue; }
    const value = known.get(id);
    if (value !== undefined) values.set(id, value);
  }
  if (rest.length) for (const [id, value] of await read(rest)) values.set(id, value);
  return values;
}

export type CompanyCard = {
  companyWorkspaceId: string;
  name: string;
  /** First paragraph of the saved overview (company_datas `summary`), read without its per-sentence source links. */
  overview: string;
  /** The overview paragraph's sources, each URL once, for readers that may cite them. */
  sources: string[];
  /** The workspace's own description, shown when there is no saved overview. */
  description: string;
  /** One line of facts on record. */
  facts: string;
  /** One line of dated hiring signals on record, and when they were last checked. */
  signals?: string;
  /** One line of the company's standing: headcount and its change, average pay, funding. */
  standing: string;
  /** One line of the schools LinkedIn shows for its members, as background. */
  schools?: string;
  /** One line of this person's history with the company. */
  personal: string;
  /** One line of the people found to contact there, when the read asked for them. */
  contacts?: string;
  site: string;
  /** Labels of the research saved for the company. */
  topics: string[];
};

const clip = (value: unknown, size: number) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
};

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
  const [{ formatCompanyFacts, readCompanyFacts }, { formatCompanyPersonalContext, readCompanyPersonalContext }, { readCompanyBundles },
    { formatCompanySignals, readCompanySignals }, { formatCompanyContacts, readCompanyContacts }] =
    await Promise.all([import("./discovery"), import("./personalContext"), import("../resources/companyData"), import("./signals"), import("./contacts")]);
  const settle = <T,>(work: () => Promise<T>, empty: T, part: string) => work().catch((error: unknown) => {
    options.signal?.throwIfAborted();
    console.warn(`[career/company-card] ${part} unavailable`, error instanceof Error ? error.message : String(error));
    return empty;
  });
  const workspaceRead = settle(async () => {
    const { data, error } = await db(admin, "company_workspace")
      .select("company_workspace_id,company_name,company_description,homepage_url").in("company_workspace_id", ids);
    if (error) throw new Error(error.message);
    return (data ?? []) as Row[];
  }, [] as Row[], "workspaces");
  const known = options.known;
  // The overview and the saved enrollment table, in one read.
  const bundleRead = withKnown(ids, known?.bundles, rest => settle(async () =>
    new Map((await readCompanyBundles(admin, rest, [NATIONAL_PENSION_LABEL])).map(bundle => [bundle.requestedId ?? bundle.companyRef.id, bundle])),
  new Map<string, CompanyBundle>(), "saved research"));
  // The standing takes the enrollment table from that read; its other parts are read meanwhile.
  const standingRead = withKnown(ids, known?.standing, rest => settle(() =>
    readCompanyStanding(admin, rest, { saved: bundleRead.then(bundles => [...bundles.values()]), signal: options.signal }), new Map(), "standing"));
  const [workspaces, bundleOf, facts, signalsOf, personal, standingOf, contactsOf] = await Promise.all([
    workspaceRead,
    bundleRead,
    options.facts === false ? new Map<string, CompanyFacts>()
      : withKnown(ids, known?.facts, rest => settle(() => readCompanyFacts(admin, rest, { userId: options.userId, signal: options.signal }), new Map<string, CompanyFacts>(), "facts")),
    options.facts === false ? new Map<string, CompanySignals>()
      : settle(() => readCompanySignals(admin, ids, undefined, options.signal), new Map<string, CompanySignals>(), "hiring signals"),
    options.personal === false ? new Map<string, CompanyPersonalContext>()
      : withKnown(ids, known?.personal, rest => settle(() => readCompanyPersonalContext(admin, options.userId, rest, { recommended: true }), new Map<string, CompanyPersonalContext>(), "personal context")),
    standingRead,
    options.contacts ? settle(() => readCompanyContacts(admin, ids), new Map(), "contacts") : new Map(),
  ]);
  const workspaceOf = new Map(workspaces.map(row => [String(row.company_workspace_id), row]));
  const now = options.now ?? new Date();
  for (const id of ids) {
    const row = workspaceOf.get(id), bundle = bundleOf.get(id);
    const factLine = formatCompanyFacts(facts.get(id), { now });
    const signalLine = options.facts === false ? "" : formatCompanySignals(options.signals?.get(id) ?? signalsOf.get(id), { now });
    const personalLine = formatCompanyPersonalContext(personal.get(id));
    if (!row && !bundle && !factLine && !signalLine && !personalLine) continue;
    cards.set(id, {
      companyWorkspaceId: id,
      name: String(row?.company_name ?? bundle?.name ?? "").trim(),
      ...overviewParts(bundle?.summary?.content),
      description: clip(row?.company_description, DESCRIPTION_CHARS),
      facts: factLine,
      signals: signalLine,
      standing: formatCompanyStanding(standingOf.get(id)),
      schools: formatSchoolMix(standingOf.get(id)?.schools),
      personal: personalLine,
      contacts: formatCompanyContacts(contactsOf.get(id)),
      site: String(row?.homepage_url || bundle?.website || "").trim(),
      topics: (bundle?.labels ?? []).map(label => label.label),
    });
  }
  return cards;
}

/**
 * The card as lines: what the company does, the facts on record, its hiring signals, its standing, this person's history and the people to contact. savedOverview=false leaves out the overview paragraph, for a caller that
 * shows the whole overview with its sources.
 */
export function formatCompanyCard(card: CompanyCard, options: { savedOverview?: boolean; sources?: boolean } = {}) {
  const shownOverview = options.savedOverview !== false && Boolean(card.overview);
  const about = options.savedOverview === false ? (card.overview ? "" : card.description) : card.overview || card.description;
  // A reader that may cite the overview gets its sources once; lists and receipts leave them out.
  const sources = shownOverview && options.sources !== false && card.sources.length ? `Sources: ${card.sources.join(" · ")}` : "";
  return [about, sources, card.facts, card.signals, card.standing, card.schools, card.personal, card.contacts].filter(Boolean).join("\n");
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
