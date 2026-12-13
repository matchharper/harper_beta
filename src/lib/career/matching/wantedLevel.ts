/**
 * The level a person should target next: the required-experience band and the pay band of their next roles
 * (2026-12-11). One Decisions call estimates both from the same person text the scorer reads; the answer is kept
 * with the search that asked (external_recommendation_runs.request.wantedLevel) and later searches reuse it for
 * WANTED_LEVEL_DAYS, or until the profile changes. A periodic run's search uses it twice: as the pay benchmark of
 * its retrieval when Harper gave none, and when choosing which postings to score (predictedFit.ts).
 *
 * It is an estimate for ordering postings. It is not shown to the person or to Harper, and it filters nothing.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { PPLX_DECIDER_FLASH_MODEL, sendDecisions } from "@/lib/llm/decisions";

export const WANTED_LEVEL_DAYS = 90;

/** Bands are positions on a scale; an estimate is the probability-weighted position, so it can fall between two. */
const SENIORITY_BANDS = [
  { value: "y0_1", from: 0, description: "New graduate or under 1 year of experience required" },
  { value: "y1_3", from: 1, description: "About 1 to 3 years required" },
  { value: "y3_5", from: 3, description: "About 3 to 5 years required" },
  { value: "y5_8", from: 5, description: "About 5 to 8 years required" },
  { value: "y8_12", from: 8, description: "About 8 to 12 years required" },
  { value: "y12p", from: 12, description: "More than 12 years required, director or executive level" },
] as const;
/** `typical` is the pay a search benchmarks against when the estimate sits on the band. */
const SALARY_BANDS = [
  { value: "s_lt40", from: 0, typical: 33_000_000, description: "Under 40 million KRW" },
  { value: "s40_55", from: 40_000_000, typical: 47_500_000, description: "40 to 55 million KRW" },
  { value: "s55_70", from: 55_000_000, typical: 62_500_000, description: "55 to 70 million KRW" },
  { value: "s70_90", from: 70_000_000, typical: 80_000_000, description: "70 to 90 million KRW" },
  { value: "s90_120", from: 90_000_000, typical: 105_000_000, description: "90 to 120 million KRW" },
  { value: "s120_180", from: 120_000_000, typical: 150_000_000, description: "120 to 180 million KRW" },
  { value: "s180p", from: 180_000_000, typical: 220_000_000, description: "Over 180 million KRW" },
] as const;

const QUESTIONS = [
  {
    name: "seniority", type: "choice",
    instructions: "Judge the person, not any posting. Which required-experience band do the roles this person should target next mostly have? Weigh their total relevant experience, the level of their recent roles, and what they said they want.",
    choices: SENIORITY_BANDS.map(({ value, description }) => ({ value, description })),
  },
  {
    name: "salary", type: "choice",
    instructions: "Which annual base salary band would this person realistically target for their next role, given their current level, their market, and any pay they stated? Amounts are in Korean won per year; convert other currencies at about 1 USD = 1,400 KRW.",
    choices: SALARY_BANDS.map(({ value, description }) => ({ value, description })),
  },
];

export type WantedLevel = {
  /** Position on SENIORITY_BANDS, 0–5; null when the model gave no answer. */
  seniorityBand: number | null;
  /** Position on SALARY_BANDS, 0–6; null when the model gave no answer. */
  salaryBand: number | null;
  /** The pay at that position, in KRW a year: a search's pay benchmark. */
  salaryKrw: number | null;
  estimatedAt: string;
  model: string;
  profileRevision?: number | null;
};

const bandOf = (bands: ReadonlyArray<{ from: number }>, value: number) => {
  let band = 0;
  bands.forEach((item, index) => { if (value >= item.from) band = index; });
  return band;
};
export const salaryBandOf = (annualKrw: number) => bandOf(SALARY_BANDS, annualKrw);

/**
 * The least experience a posting asks for, in years, from its seniority text ("5년 이상", "3년~5년", "신입",
 * "mid_senior", "Director"); null when the text does not say.
 */
export function requiredYears(seniority: string | null | undefined): number | null {
  const text = String(seniority ?? "").trim();
  if (!text) return null;
  const years = /(\d+)\s*년\s*(?:[~-]\s*\d+\s*년|이상)/.exec(text) ?? /(\d+)\s*\+?\s*(?:years|yrs)/i.exec(text);
  if (years) return Number(years[1]);
  if (/\d+\s*년\s*이하/.test(text) || text.includes("무관") || text.includes("신입")) return 0;
  const lower = text.toLowerCase();
  const named: Array<[string, number]> = [
    ["intern", 0], ["entry", 0], ["junior", 0], ["associate", 1], ["mid-senior", 4], ["mid_senior", 4],
    ["senior manager", 8], ["manager", 6], ["director", 10], ["vice", 12], ["executive", 15], ["principal", 8],
    ["staff", 7], ["lead", 6],
  ];
  const found = named.filter(([name]) => lower.includes(name)).map(([, from]) => from);
  if (!found.length) {
    if (lower.includes("senior")) found.push(6);
    if (/\bmid\b/.test(lower)) found.push(3);
  }
  return found.length ? Math.min(...found) : null;
}
export function seniorityBandOf(seniority: string | null | undefined) {
  const years = requiredYears(seniority);
  return years === null ? null : bandOf(SENIORITY_BANDS, years);
}

type Probability = { value?: unknown; probability?: unknown };
/** The probability-weighted position of an answer on its bands; null without a usable answer. */
function expectedBand(bands: ReadonlyArray<{ value: string }>, probabilities: unknown) {
  if (!Array.isArray(probabilities)) return null;
  let total = 0, weighted = 0;
  for (const item of probabilities as Probability[]) {
    const band = bands.findIndex(candidate => candidate.value === item?.value);
    const probability = Number(item?.probability);
    if (band < 0 || !Number.isFinite(probability) || probability <= 0) continue;
    total += probability;
    weighted += probability * band;
  }
  return total > 0 ? weighted / total : null;
}
/** Pay at a position between two bands: between their typical values, on a ratio scale. */
function payAt(band: number) {
  const low = Math.floor(band), high = Math.min(SALARY_BANDS.length - 1, low + 1);
  const from = SALARY_BANDS[low].typical, to = SALARY_BANDS[high].typical;
  return Math.round(from * (to / from) ** (band - low) / 100_000) * 100_000;
}

export function readWantedLevelAnswers(answers: unknown, model: string, now = new Date()): WantedLevel | null {
  const list = Array.isArray(answers) ? answers as Array<{ name?: unknown; probabilities?: unknown }> : [];
  const seniorityBand = expectedBand(SENIORITY_BANDS, list.find(answer => answer?.name === "seniority")?.probabilities);
  const salaryBand = expectedBand(SALARY_BANDS, list.find(answer => answer?.name === "salary")?.probabilities);
  if (seniorityBand === null && salaryBand === null) return null;
  return { seniorityBand, salaryBand, salaryKrw: salaryBand === null ? null : payAt(salaryBand), estimatedAt: now.toISOString(), model };
}

const WANTED_LEVEL_TIMEOUT_MS = 8_000;

/** One Decisions call over the person text the scorer reads (scoringInput.ts buildScoringInputParts().shared). */
export async function estimateWantedLevel(personText: string, options: { signal?: AbortSignal; fetch?: typeof fetch } = {}) {
  const { response, call } = await sendDecisions({ input: personText, questions: QUESTIONS },
    // The search waits for this before it starts: a slow answer costs the estimate, not the search's time.
    { timeoutMs: WANTED_LEVEL_TIMEOUT_MS, signal: options.signal, fetch: options.fetch, fallbackModel: PPLX_DECIDER_FLASH_MODEL });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Wanted-level estimate HTTP ${response.status}`);
  }
  return readWantedLevelAnswers(call.readAnswers(await response.json())?.answers, call.model);
}

/** The estimate a recent search of theirs kept, when it is still current for this profile. */
export async function readWantedLevel(admin: TalentAdminClient, userId: string, options: { profileRevision?: number | null; now?: Date } = {}) {
  const [row] = await executeSql<{ wanted: WantedLevel | null }>(admin, `
    SELECT r.request->'wantedLevel' AS wanted
    FROM public.external_recommendation_runs r
    WHERE r.talent_id = ${sqlLiteral(userId)}::uuid AND r.variant = 'career_agent' AND r.request ? 'wantedLevel'
      AND r.created_at > ${sqlLiteral(new Date((options.now ?? new Date()).getTime() - WANTED_LEVEL_DAYS * 86_400_000).toISOString())}::timestamptz
    ORDER BY r.created_at DESC`, 1);
  const wanted = row?.wanted;
  if (!wanted || typeof wanted !== "object") return null;
  const stale = Date.parse(wanted.estimatedAt) < (options.now ?? new Date()).getTime() - WANTED_LEVEL_DAYS * 86_400_000;
  const otherProfile = options.profileRevision != null && wanted.profileRevision != null && wanted.profileRevision !== options.profileRevision;
  return stale || otherProfile ? null : wanted;
}

/**
 * The person's wanted level for a search nobody waits on: the kept estimate, else a new one. A failed estimate
 * leaves the search without one; the next search asks again.
 */
export async function wantedLevelFor(args: {
  admin: TalentAdminClient; userId: string; personText: string; profileRevision?: number | null; signal?: AbortSignal;
}): Promise<WantedLevel | null> {
  const kept = await readWantedLevel(args.admin, args.userId, { profileRevision: args.profileRevision }).catch(() => null);
  if (kept) return kept;
  try {
    const estimated = await estimateWantedLevel(args.personText, { signal: args.signal });
    return estimated ? { ...estimated, profileRevision: args.profileRevision ?? null } : null;
  } catch (error) {
    args.signal?.throwIfAborted();
    console.warn("[career-matching] wanted level not estimated", { reason: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
