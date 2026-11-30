/**
 * A company's standing as durable facts: what its Korean entity pays on average according to National Pension
 * records, how it has been funded, and how many people LinkedIn lists. These are the facts that tell a strong
 * company from a merely similar one (docs/career-good-opportunity-recommendation-ko.md 2.18). The evaluator and
 * Harper read the same line; how much it matters for a person is their judgment.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
const cleanText = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const normalizeName = (value: unknown) => cleanText(value).toLocaleLowerCase("ko-KR").replace(/[\s.,()]/g, "");

const UNKNOWN_FUNDING = /^(unknown|n\/a|none|미확인|알 수 없음|없음|-)\.?$/i;
export const usableFunding = (value: unknown, maxLength: number) => {
  const text = cleanText(value).replace(/\.$/, "");
  if (!text || UNKNOWN_FUNDING.test(text) || /unknown|미확인/i.test(text)) {
    return null;
  }
  return text.length <= maxLength ? text : null;
};

/** "2026년 9월 · Series B · US$31.8M" is how the research step writes the last round. */
export function parseLastRound(description: unknown, stage: unknown) {
  const text = cleanText(description);
  const match = text.match(
    /^(\d{4})년\s*(\d{1,2})월\s*·\s*([^·]+?)\s*·\s*(.+)$/
  );
  if (match) {
    return {
      amount: usableFunding(match[4], 24),
      date: `${match[1]}-${match[2].padStart(2, "0")}`,
      stage: usableFunding(match[3], 32),
    };
  }
  const fallbackStage = usableFunding(stage, 32);
  return fallbackStage
    ? { amount: null, date: null, stage: fallbackStage }
    : null;
}

/** company_datas label of a company's monthly National Pension enrollment (scripts/nps/README.md). */
export const NATIONAL_PENSION_LABEL = "국민연금 가입 현황";

/** Contribution rate (employer and employee together) of the month's bill. */
const pensionRate = (month: string) => (month >= "2026-01" ? 0.095 : 0.09);
/** Ceiling of the reported monthly income a contribution is charged on, from the month it applies. */
const PENSION_CEILINGS: Array<[string, number]> = [["2024-07", 6_170_000], ["2025-07", 6_370_000], ["2026-07", 6_590_000]];
const pensionCeiling = (month: string) => [...PENSION_CEILINGS].reverse().find(([from]) => month >= from)?.[1];

export type PensionStanding = {
  /** The enrolled workplace's name as the record gives it (the Korean entity of a foreign company). */
  entity?: string;
  month: string;
  members: number;
  firstMonth?: { month: string; members: number };
  joined: number | null;
  left: number | null;
  /** Average reported monthly income of the enrolled, from the month's bill; capped at the ceiling. */
  averageIncome?: number;
  ceiling?: number;
};

export type FundingStanding = {
  stage?: string;
  total?: string;
  lastRound?: { date: string | null; stage: string | null; amount: string | null };
  investors: string[];
  researchedAt?: string;
};

/** The schools LinkedIn shows for a company's members: self-reported, every function, the largest only. */
export type SchoolMix = { members: number; asOf?: string; top: Array<{ school: string; count: number }> };

export type CompanyStanding = { pension?: PensionStanding; funding?: FundingStanding; linkedinEmployees?: number; schools?: SchoolMix };

/** Fewer members than this make a school's share mostly chance. */
const SCHOOL_MIX_MIN_MEMBERS = 30;
const SCHOOL_MIX_SHOWN = 4;

export function schoolMixOf(peopleStats: unknown, members: number | undefined, asOf?: string): SchoolMix | undefined {
  if (!members || members < SCHOOL_MIX_MIN_MEMBERS || !Array.isArray(peopleStats)) return undefined;
  const stat = peopleStats.find(item => item?.statTitle === "School");
  const top = (Array.isArray(stat?.values) ? stat.values : [])
    .map((value: Row) => ({ school: cleanText(value?.title), count: Number(value?.count) }))
    .filter((value: { school: string; count: number }) => value.school && value.count > 0 && value.count <= members)
    .sort((a: { count: number }, b: { count: number }) => b.count - a.count).slice(0, SCHOOL_MIX_SHOWN);
  return top.length ? { members, asOf: asOf?.slice(0, 10) || undefined, top } : undefined;
}

export function formatSchoolMix(mix: SchoolMix | undefined) {
  if (!mix) return "";
  const shares = mix.top.map(item => `${item.school} ${Math.max(1, Math.round(item.count / mix.members * 100))}%`).join(", ");
  return `Most common schools of its LinkedIn members (share of all ${mix.members.toLocaleString("en")}, self-reported${mix.asOf ? `, as of ${mix.asOf}` : ""}; background only, not a measure of the team): ${shares}`;
}

const number = (cell: string | undefined) => {
  const text = String(cell ?? "").replace(/[,\s]/g, "");
  if (!text || text === "-") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

/** The saved monthly table (latest month, the first month, joins and leaves, and the month's bill). */
export function parsePensionStanding(content: string | null | undefined): PensionStanding | undefined {
  if (!content) return undefined;
  const months: Array<{ month: string; members: number; hires: number | null; leaves: number | null; bill: number | null }> = [];
  for (const line of content.split(/\r?\n/)) {
    const cells = line.split("|").map(cell => cell.trim());
    if (!/^\d{4}-\d{2}$/.test(cells[1] ?? "")) continue;
    const members = number(cells[2]);
    if (members === null) continue;
    months.push({ month: cells[1], members, hires: number(cells[3]), leaves: number(cells[4]), bill: number(cells[5]) });
  }
  if (!months.length) return undefined;
  months.sort((a, b) => a.month.localeCompare(b.month));
  const first = months[0], last = months[months.length - 1];
  const sum = (pick: (m: (typeof months)[number]) => number | null) => {
    const values = months.map(pick).filter((v): v is number => v !== null);
    return values.length ? values.reduce((total, v) => total + v, 0) : null;
  };
  const ceiling = pensionCeiling(last.month);
  const averageIncome = last.bill && last.members ? last.bill / last.members / pensionRate(last.month) : undefined;
  const entity = content.match(/사업장:\s*([^·\n]+?)\s*·/)?.[1]?.trim();
  return {
    entity,
    month: last.month,
    members: last.members,
    firstMonth: months.length > 1 ? { month: first.month, members: first.members } : undefined,
    joined: sum(m => m.hires),
    left: sum(m => m.leaves),
    averageIncome,
    ceiling,
  };
}

const million = (won: number) => `KRW ${(won / 1_000_000).toFixed(2)}M`;

export function formatPensionStanding(p: PensionStanding | undefined, months = 12) {
  if (!p) return "";
  const flow = [
    p.firstMonth ? `${p.firstMonth.members} in ${p.firstMonth.month}` : "",
    p.joined !== null || p.left !== null ? `${months} months +${p.joined ?? 0}/−${p.left ?? 0}` : "",
  ].filter(Boolean).join("; ");
  const pay = p.averageIncome && p.ceiling
    ? `; average reported monthly income ${million(p.averageIncome)}, ${Math.round(Math.min(p.averageIncome, p.ceiling) / p.ceiling * 100)}% of the ${million(p.ceiling)} ceiling`
    : "";
  return `National Pension (Korea${p.entity ? `, ${p.entity}` : ""}): ${p.members} enrolled employees as of ${p.month}${flow ? ` (${flow})` : ""}${pay}`;
}

/** "FuturePlay(Seed Round), TIPS Program(Grant)" and "A, B, and C" both become names. */
export function parseInvestorNames(...values: unknown[]) {
  const names: { name: string; round: string | null }[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const text = cleanText(value).replace(/\.$/, "");
    if (!text || UNKNOWN_FUNDING.test(text)) continue;
    for (const part of text.split(/,|;|\s+and\s+|\s+&\s+|·/)) {
      const match = part
        .trim()
        .replace(/^and\s+/i, "")
        .match(/^(.+?)\s*(?:\(([^)]*)\))?$/);
      const name = cleanText(match?.[1]);
      const round = cleanText(match?.[2]) || null;
      if (!name || name.length > 60 || /grant|정부|program/i.test(round ?? ""))
        continue;
      const key = normalizeName(name);
      if (seen.has(key)) continue;
      seen.add(key);
      names.push({ name, round });
    }
  }
  return names.slice(0, 8);
}


/** The latest researched funding row of a company (company_data, confidence 70 or more). */
export function fundingStandingOf(row: Row | undefined): FundingStanding | undefined {
  if (!row) return undefined;
  const total = usableFunding(row.total_funding_raised, 40) ?? undefined;
  const lastRound = parseLastRound(row.last_funding_round_description, null) ?? undefined;
  const stage = usableFunding(row.last_funding_stage, 32) ?? undefined;
  const investors = parseInvestorNames(row.main_investors).map(investor => investor.name);
  if (!total && !lastRound?.amount && !stage && !investors.length) return undefined;
  return { stage, total, lastRound, investors, researchedAt: String(row.searched_at ?? row.updated_at ?? "").slice(0, 7) || undefined };
}

export function formatFundingStanding(f: FundingStanding | undefined) {
  if (!f) return "";
  const round = f.lastRound?.amount
    ? `last round ${[f.lastRound.stage ?? f.stage, f.lastRound.amount].filter(Boolean).join(" ")}${f.lastRound.date ? ` (${f.lastRound.date})` : ""}`
    : f.stage ? `latest stage ${f.stage}` : "";
  const parts = [round, f.total ? `${f.total} raised in total` : "", f.investors.length ? `investors ${f.investors.slice(0, 5).join(", ")}` : ""];
  return `Funding${f.researchedAt ? ` (researched ${f.researchedAt})` : ""}: ${parts.filter(Boolean).join("; ")}`;
}

/** One line: National Pension enrollment and pay, funding, LinkedIn size. Empty when nothing is on record. */
export function formatCompanyStanding(s: CompanyStanding | undefined) {
  if (!s) return "";
  return [
    formatPensionStanding(s.pension),
    formatFundingStanding(s.funding),
    s.linkedinEmployees ? `LinkedIn lists ${s.linkedinEmployees.toLocaleString("en")} employees` : "",
  ].filter(Boolean).join(" · ");
}

/** An `in` filter travels in the request URL, so hundreds of IDs are read in parts. */
const IN_PART = 100;
async function inParts<T, R>(ids: readonly T[], read: (part: T[]) => Promise<R[]>) {
  const parts: T[][] = [];
  for (let i = 0; i < ids.length; i += IN_PART) parts.push(ids.slice(i, i + IN_PART));
  return (await Promise.all(parts.map(read))).flat();
}

/**
 * Funding and LinkedIn size of these companies, and their National Pension standing from the saved table when
 * `pension` is given (a caller that already read the table passes it; otherwise it is read here). A part that
 * cannot be read is left out; the rest still arrives.
 */
export async function readCompanyStanding(admin: TalentAdminClient, companyWorkspaceIds: readonly string[],
  options: {
    pensionTables?: ReadonlyMap<string, string>;
    /** The caller's read of these companies' saved research with the enrollment table; resolving to nothing reads it here. */
    saved?: Promise<Awaited<ReturnType<typeof import("../resources/companyData").readCompanyBundles>> | undefined>;
    /** company_workspace rows with company_db_id the caller already read. */
    workspaces?: readonly Row[];
    signal?: AbortSignal;
  } = {}): Promise<Map<string, CompanyStanding>> {
  const ids = [...new Set(companyWorkspaceIds.filter(Boolean))];
  const standing = new Map<string, CompanyStanding>();
  if (!ids.length) return standing;
  const settle = async <T,>(work: () => Promise<T>, empty: T, part: string) => {
    try { return await work(); } catch (error) {
      options.signal?.throwIfAborted();
      console.warn(`[career/company-standing] ${part} unavailable`, error instanceof Error ? error.message : String(error));
      return empty;
    }
  };
  const [funding, workspaces, tables] = await Promise.all([
    settle(() => inParts(ids, async part => {
      const { data, error } = await db(admin, "company_data")
        .select("company_workspace_id,total_funding_raised,last_funding_stage,last_funding_round_description,main_investors,confidence,searched_at,updated_at")
        .in("company_workspace_id", part).gte("confidence", 70).order("updated_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    }), [] as Row[], "funding"),
    options.workspaces ? Promise.resolve(options.workspaces) : settle(() => inParts(ids, async part => {
      const { data, error } = await db(admin, "company_workspace").select("company_workspace_id,company_db_id").in("company_workspace_id", part);
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    }), [] as Row[], "workspaces"),
    options.pensionTables ? Promise.resolve(options.pensionTables) : settle(async () => {
      const { readCompanyBundles } = await import("../resources/companyData");
      const bundles = await options.saved ?? await readCompanyBundles(admin, ids, [NATIONAL_PENSION_LABEL]);
      return new Map(bundles.flatMap(bundle => {
        const row = bundle.items.find(item => item.label === NATIONAL_PENSION_LABEL);
        return row ? [[bundle.requestedId ?? bundle.companyRef.id, row.content] as const] : [];
      }));
    }, new Map<string, string>(), "pension"),
  ]);
  const dbIds = [...new Set(workspaces.map(row => row.company_db_id).filter((id: unknown) => id != null))];
  const sizes = dbIds.length ? await settle(async () => {
    const rows = await inParts(dbIds, async part => {
      const { data, error } = await db(admin, "company_db")
        .select("id,employees:harvestapi_information->employeeCount,people:harvestapi_information->peopleStats,last_harvestapi_updated_at").in("id", part);
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    });
    return new Map(rows.map(row => [row.id, row]));
  }, new Map<unknown, Row>(), "LinkedIn size") : new Map<unknown, Row>();
  const fundingOf = new Map<string, Row>();
  for (const row of funding) if (!fundingOf.has(row.company_workspace_id)) fundingOf.set(row.company_workspace_id, row);
  for (const id of ids) {
    const linkedin = sizes.get(workspaces.find(row => row.company_workspace_id === id)?.company_db_id);
    const size = linkedin ? Number(linkedin.employees) : undefined;
    const schools = schoolMixOf(linkedin?.people, size, String(linkedin?.last_harvestapi_updated_at ?? ""));
    const value: CompanyStanding = {
      ...(schools ? { schools } : {}),
      pension: parsePensionStanding(tables.get(id)),
      funding: fundingStandingOf(fundingOf.get(id)),
      linkedinEmployees: size && Number.isFinite(size) && size > 0 ? size : undefined,
    };
    if (value.pension || value.funding || value.linkedinEmployees) standing.set(id, value);
  }
  return standing;
}
