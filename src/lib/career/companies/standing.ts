/**
 * A company's standing as durable facts: how many people work there and how that changed, what it pays on
 * average, and how it has been funded. These are the facts that tell a strong company from a merely similar one
 * (docs/career-good-opportunity-recommendation-ko.md 2.18). The evaluator and Harper read the same line; how much
 * it matters for a person is their judgment. The headcount is the one the company page shows
 * (chooseCompanyHeadcount); the line names facts, not the records they come from.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { MIN_KOREA_SHARE, chooseCompanyHeadcount, type CompanyHeadcount, type CompanyProfileHeadcountMonth } from "@/lib/career/companyProfileTypes";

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

/** Average reported monthly pay of the enrolled Korean staff, from the latest month's bill; each person counts up to the ceiling. */
export type CompanyPay = {
  month: string;
  average: number;
  ceiling?: number;
  /** The records cover only the company's Korean office, not the whole company. */
  koreanOffice?: boolean;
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

export type CompanyStanding = { headcount?: CompanyHeadcount; pay?: CompanyPay; funding?: FundingStanding; schools?: SchoolMix };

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
  return `Most common schools of its people (self-reported${mix.asOf ? `, as of ${mix.asOf}` : ""}; background only, not a measure of the team): ${shares}`;
}

const number = (cell: string | undefined) => {
  const text = String(cell ?? "").replace(/[,\s]/g, "");
  if (!text || text === "-") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

type RecordMonth = CompanyProfileHeadcountMonth & { bill: number | null };

/** The saved monthly table: members, joins, leaves and the month's bill, oldest first. */
export function parseRecordMonths(content: string | null | undefined): RecordMonth[] {
  if (!content) return [];
  const months: RecordMonth[] = [];
  for (const line of content.split(/\r?\n/)) {
    const cells = line.split("|").map(cell => cell.trim());
    if (!/^\d{4}-\d{2}$/.test(cells[1] ?? "")) continue;
    const members = number(cells[2]);
    if (members === null) continue;
    months.push({ month: cells[1], members, hires: number(cells[3]), leaves: number(cells[4]), bill: number(cells[5]) });
  }
  return months.sort((a, b) => a.month.localeCompare(b.month));
}

/** Average monthly pay from the latest month's bill: the bill is the contribution rate of everyone's reported pay. */
export function payOf(months: readonly RecordMonth[]): CompanyPay | undefined {
  const last = months.at(-1);
  if (!last?.bill || !last.members) return undefined;
  return { month: last.month, average: last.bill / last.members / pensionRate(last.month), ceiling: pensionCeiling(last.month) };
}

const million = (won: number) => `KRW ${(won / 1_000_000).toFixed(2)}M`;
const people = (n: number) => n.toLocaleString("en");

/** One headcount: the count with its 12-month change when monthly records give it, else the count or size range. */
export function formatHeadcount(headcount: CompanyHeadcount | undefined) {
  if (!headcount) return "";
  if (headcount.kind === "range") {
    const { start, end } = headcount.range;
    return start == null ? "" : `headcount ${people(start)}${end ? `–${people(end)}` : "+"}`;
  }
  const change = headcount.change;
  if (!change) return `headcount ${people(headcount.count)}`;
  const flow = [`${people(change.current - change.change)} in ${change.firstMonth}`,
    change.hires !== null && change.leaves !== null ? `${people(change.hires)} joined, ${people(change.leaves)} left since` : ""].filter(Boolean).join("; ");
  return `headcount ${people(change.current)} as of ${change.lastMonth} (${flow})`;
}

/** Average monthly pay; pay above the ceiling counts as the ceiling, so a company paying most people more reads at it. */
export function formatPay(pay: CompanyPay | undefined) {
  if (!pay) return "";
  const cap = pay.ceiling ? `, each person counted up to ${million(pay.ceiling)}` : "";
  return `average monthly pay${pay.koreanOffice ? " of its Korean office" : ""} ${million(Math.min(pay.average, pay.ceiling ?? Infinity))} (${pay.month}${cap})`;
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
  // Some rows carry the epoch (1970-01-01) as searched_at for "never searched"; the row's update date is when it was researched then.
  const researchedAt = [row.searched_at, row.updated_at].map(value => String(value ?? "").slice(0, 7)).find(month => month >= "2000");
  return { stage, total, lastRound, investors, researchedAt };
}

export function formatFundingStanding(f: FundingStanding | undefined) {
  if (!f) return "";
  const round = f.lastRound?.amount
    ? `last round ${[f.lastRound.stage ?? f.stage, f.lastRound.amount].filter(Boolean).join(" ")}${f.lastRound.date ? ` (${f.lastRound.date})` : ""}`
    : f.stage ? `latest stage ${f.stage}` : "";
  const parts = [round, f.total ? `${f.total} raised in total` : "", f.investors.length ? `investors ${f.investors.slice(0, 5).join(", ")}` : ""];
  return `Funding${f.researchedAt ? ` (researched ${f.researchedAt})` : ""}: ${parts.filter(Boolean).join("; ")}`;
}

/** One line: headcount and its change, average pay, funding. Empty when nothing is on record. */
export function formatCompanyStanding(s: CompanyStanding | undefined) {
  if (!s) return "";
  return [formatHeadcount(s.headcount), formatPay(s.pay), formatFundingStanding(s.funding)].filter(Boolean).join(" · ");
}

/** An `in` filter travels in the request URL, so hundreds of IDs are read in parts. */
const IN_PART = 100;
/** LinkedIn size of a workspace's directory company is read in parts too: each part is answered at the same time. */
const LINKEDIN_PART = 175;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function inParts<T, R>(ids: readonly T[], read: (part: T[]) => Promise<R[]>, size = IN_PART) {
  const parts: T[][] = [];
  for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
  return (await Promise.all(parts.map(read))).flat();
}

/**
 * Each workspace's LinkedIn size from its directory company, in one read. Of the profile's people stats only the
 * first "School" stat is read: schoolMixOf uses nothing else, and the whole list made this read about 1.8 MB for
 * 600 companies (2026-11-30).
 */
async function readLinkedinSizes(admin: TalentAdminClient, ids: readonly string[]) {
  const { executeSql } = await import("@/lib/externalRecommendationsV2/retrieval");
  return inParts(ids.filter(id => UUID.test(id)), part => executeSql<Row>(admin, `
    SELECT cw.company_workspace_id::text AS company_workspace_id,
      cd.harvestapi_information->'employeeCount' AS employees, cd.employee_count_range AS size_range,
      (SELECT jsonb_agg(stat) FROM (
        SELECT stat FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cd.harvestapi_information->'peopleStats')='array'
          THEN cd.harvestapi_information->'peopleStats' END) WITH ORDINALITY listed(stat, position)
        WHERE stat->>'statTitle'='School' ORDER BY position LIMIT 1) school) AS people,
      cd.last_harvestapi_updated_at
    FROM public.company_workspace cw JOIN public.company_db cd ON cd.id=cw.company_db_id
    WHERE cw.company_workspace_id = ANY(ARRAY[${part.map(id => `'${id}'::uuid`).join(",")}])`, part.length), LINKEDIN_PART);
}

/**
 * Headcount, average pay and funding of these companies: the monthly Korean records saved for a company, its
 * LinkedIn page and researched funding. A part that cannot be read is left out; the rest still arrives.
 */
export async function readCompanyStanding(admin: TalentAdminClient, companyWorkspaceIds: readonly string[],
  options: {
    /** The caller's read of these companies' saved research with the enrollment table; resolving to nothing reads it here. */
    saved?: Promise<Awaited<ReturnType<typeof import("../resources/companyData").readCompanyBundles>> | undefined>;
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
  const [funding, sizes, tables] = await Promise.all([
    settle(() => inParts(ids, async part => {
      const { data, error } = await db(admin, "company_data")
        .select("company_workspace_id,total_funding_raised,last_funding_stage,last_funding_round_description,main_investors,confidence,searched_at,updated_at")
        .in("company_workspace_id", part).gte("confidence", 70).order("updated_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    }), [] as Row[], "funding"),
    settle(async () => new Map((await readLinkedinSizes(admin, ids)).map(row => [row.company_workspace_id, row])),
      new Map<string, Row>(), "LinkedIn size"),
    settle(async () => {
      const { readCompanyBundles } = await import("../resources/companyData");
      const bundles = await options.saved ?? await readCompanyBundles(admin, ids, [NATIONAL_PENSION_LABEL]);
      return new Map(bundles.flatMap(bundle => {
        const row = bundle.items.find(item => item.label === NATIONAL_PENSION_LABEL);
        return row ? [[bundle.requestedId ?? bundle.companyRef.id, row.content] as const] : [];
      }));
    }, new Map<string, string>(), "pension"),
  ]);
  const fundingOf = new Map<string, Row>();
  for (const row of funding) if (!fundingOf.has(row.company_workspace_id)) fundingOf.set(row.company_workspace_id, row);
  for (const id of ids) {
    const linkedin = sizes.get(id);
    const size = linkedin ? Number(linkedin.employees) : undefined;
    const schools = schoolMixOf(linkedin?.people, size, String(linkedin?.last_harvestapi_updated_at ?? ""));
    const months = parseRecordMonths(tables.get(id));
    const headcount = chooseCompanyHeadcount({ months, linkedin: size, range: linkedin?.size_range }) ?? undefined;
    const pay = payOf(months);
    // Records that describe only a Korean office say what that office pays.
    if (pay && size && size > 0 && months.at(-1)!.members / size < MIN_KOREA_SHARE) pay.koreanOffice = true;
    const value: CompanyStanding = {
      ...(schools ? { schools } : {}),
      headcount,
      pay,
      funding: fundingStandingOf(fundingOf.get(id)),
    };
    if (value.headcount || value.pay || value.funding) standing.set(id, value);
  }
  return standing;
}
