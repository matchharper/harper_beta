/**
 * Which of a search's unscored postings are worth a Decisions score (2026-12-11).
 *
 * A periodic run's search finds about 300 postings. Scoring all of them every run is the cost; scoring only the
 * likeliest keeps the result nearly the same: on 300 held-out searches the five best of the 30 likeliest averaged
 * 70.2 against 72.1 with everything scored, and by title similarity alone 64.5
 * (docs/career-good-opportunity-recommendation-ko.md 2.21). No model is called here. The likelihood is read from
 * scores that already exist:
 *   - cf: what people whose earlier scores move with this person's were scored on the posting,
 *   - cbf / cbfTop: what this person was scored on the postings most like it, and how close it is to the ones
 *     they scored high on,
 *   - company: what this person was scored on the same company's other postings,
 *   - seniority / salary: the posting's required years and pay against the level this person should target
 *     (wantedLevel.ts); pay below that level counts against a posting, pay above it does not,
 *   - title: the search's own title similarity.
 * Each is ranked within the search and the ranks are added with fixed weights, fitted on those searches.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { annualSalaryKrw } from "@/lib/externalRecommendationsV2/salary";
import { sqlLiteral } from "@/lib/talentOnboarding/jobPostingRecommendations";
import { salaryBandOf, seniorityBandOf, type WantedLevel } from "./wantedLevel";

/** Postings a search Harper runs during a periodic run scores when it finds more than this many unscored. */
export const SCORED_PER_SEARCH = 100;
/** Postings the search that opens a periodic run scores (background/recentPostings.ts). */
export const SCORED_AT_RUN_START = 30;
/**
 * Below this many scored postings of their own a person's searches are scored whole: the prediction was only
 * measured on people with at least this many, and their first scores are what later predictions read.
 */
export const HISTORY_FOR_PREDICTION = 50;
/** The person's most recent scored postings read for neighbours and for similar postings. */
const NEIGHBOUR_HISTORY = 600;
const SIMILAR_HISTORY = 300;

/** [weight of the rank within the search, added when the value is unknown]. */
const WEIGHTS = {
  cf: [0.5147, -0.0233],
  cbf: [0.1035, 0],
  cbfTop: [0.0623, 0.006],
  title: [0.0542, 0],
  company: [0.1662, -0.0193],
  seniority: [0.1146, 0.0146],
  salary: [0.0395, -0.0068],
} as const;
type Feature = keyof typeof WEIGHTS;

type PredictionRow = {
  role_id: string;
  history: number;
  others: number;
  item_z: number | null;
  cf: number | null;
  cbf: number | null;
  cbf_top: number | null;
  company: number | null;
  seniority_level: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string | null;
};

/** Each person's first level score of each posting (supabase/migrations/20261211120000_talent_role_scores.sql). */
const ROLE_SCORES = "public.talent_role_scores";

/**
 * One read of the scores a prediction needs. `asOf` leaves out scores given at or after that time, so a past
 * search can be predicted as it stood. `scoresFrom` names another relation with the same columns (a check that
 * runs before the table exists reads them from the evaluations).
 */
export function predictedFitSql(args: { userId: string; roleIds: string[]; asOf?: string | null; scoresFrom?: string }) {
  const owner = `${sqlLiteral(args.userId)}::uuid`;
  const before = args.asOf ? ` AND e.scored_at < ${sqlLiteral(args.asOf)}::timestamptz` : "";
  const roles = `ARRAY[${args.roleIds.map(id => `${sqlLiteral(id)}::uuid`).join(",")}]::uuid[]`;
  const scores = `${args.scoresFrom ?? ROLE_SCORES} e`;
  return `
WITH cand AS MATERIALIZED (
  SELECT id AS role_id FROM unnest(${roles}) AS id
), mine AS MATERIALIZED (
  SELECT e.role_id, e.score::float8 AS s, e.scored_at FROM ${scores} WHERE e.talent_id = ${owner}${before}
), me AS MATERIALIZED (
  SELECT avg(s) AS mu, GREATEST(coalesce(stddev_pop(s), 0), 5) AS sd, count(*) AS n FROM mine
), mz AS MATERIALIZED (
  SELECT m.role_id, (m.s - me.mu) / me.sd AS z, row_number() OVER (ORDER BY m.scored_at DESC, m.role_id) AS recent
  FROM mine m, me
), theirs AS MATERIALIZED (
  -- Everyone else's score of each candidate.
  SELECT e.talent_id, e.role_id, e.score::float8 AS s
  FROM ${scores} WHERE e.role_id = ANY(${roles}) AND e.talent_id <> ${owner}${before}
), raters AS MATERIALIZED (
  SELECT DISTINCT talent_id FROM theirs
), shared AS MATERIALIZED (
  -- Those people's scores of the postings this person was scored on.
  SELECT e.talent_id, e.role_id, e.score::float8 AS s
  FROM ${scores} WHERE e.role_id = ANY(ARRAY(SELECT role_id FROM mz WHERE recent <= ${NEIGHBOUR_HISTORY}))
    AND e.talent_id IN (SELECT talent_id FROM raters)${before}
), level AS MATERIALIZED (
  -- Each of them scores on their own scale; theirs is read from the scores seen here.
  SELECT talent_id, avg(s) AS mu, GREATEST(coalesce(stddev_pop(s), 0), 5) AS sd, count(*) AS n
  FROM (SELECT talent_id, s FROM shared UNION ALL SELECT talent_id, s FROM theirs) seen GROUP BY talent_id
), alike AS MATERIALIZED (
  -- How far their scores move with this person's over the postings both were scored on; few shared postings count less.
  SELECT sh.talent_id,
    CASE WHEN count(*) >= 8 THEN
      sum(m.z * (sh.s - l.mu) / l.sd) / sqrt(sum(m.z * m.z) * sum(((sh.s - l.mu) / l.sd) ^ 2) + 1e-9) * count(*) / (count(*) + 10.0)
    ELSE 0 END AS sim
  FROM shared sh JOIN mz m ON m.role_id = sh.role_id JOIN level l ON l.talent_id = sh.talent_id
  GROUP BY sh.talent_id
), cf AS MATERIALIZED (
  SELECT t.role_id, count(*) AS others, avg((t.s - l.mu) / l.sd) FILTER (WHERE l.n >= 5) AS item_z,
    sum(GREATEST(coalesce(a.sim, 0), 0) ^ 2 * (t.s - l.mu) / l.sd) / NULLIF(sum(GREATEST(coalesce(a.sim, 0), 0) ^ 2), 0) AS cf
  FROM theirs t JOIN level l ON l.talent_id = t.talent_id LEFT JOIN alike a ON a.talent_id = t.talent_id
  GROUP BY t.role_id
), h AS MATERIALIZED (
  SELECT s.embedding, m.z FROM mz m JOIN public.role_search s ON s.role_id = m.role_id
  WHERE m.recent <= ${SIMILAR_HISTORY} AND s.embedding IS NOT NULL
), high AS MATERIALIZED (
  SELECT avg(embedding) AS v FROM h WHERE z >= 1
), own_company AS MATERIALIZED (
  SELECT r.company_workspace_id, sum(m.z) / (count(*) + 2.0) AS z
  FROM mz m JOIN public.company_roles r ON r.role_id = m.role_id
  WHERE r.company_workspace_id IS NOT NULL GROUP BY r.company_workspace_id
)
SELECT c.role_id::text, (SELECT n FROM me)::int AS history, coalesce(cf.others, 0)::int AS others, cf.item_z, cf.cf,
  (SELECT sum(t.w * t.z) / NULLIF(sum(t.w), 0) FROM (
     SELECT GREATEST(1 - (h.embedding OPERATOR(public.<=>) s.embedding), 0) AS w, h.z
     FROM h ORDER BY h.embedding OPERATOR(public.<=>) s.embedding LIMIT 10) t) AS cbf,
  (SELECT 1 - (s.embedding OPERATOR(public.<=>) high.v) FROM high WHERE high.v IS NOT NULL) AS cbf_top,
  oc.z AS company,
  r.seniority_level, r.salary_min, r.salary_max, r.salary_currency, r.salary_period
FROM cand c
JOIN public.company_roles r ON r.role_id = c.role_id
LEFT JOIN public.role_search s ON s.role_id = c.role_id AND s.embedding IS NOT NULL
LEFT JOIN cf ON cf.role_id = c.role_id
LEFT JOIN own_company oc ON oc.company_workspace_id = r.company_workspace_id`;
}

/** Each value's rank within the list, 0–1; an unknown value sits in the middle. */
function ranksWithin(values: Array<number | null>) {
  const known = values.flatMap((value, index) => value === null || !Number.isFinite(value) ? [] : [{ value, index }])
    .sort((a, b) => a.value - b.value);
  const ranks = values.map(() => 0.5);
  if (known.length > 1) known.forEach((item, position) => { ranks[item.index] = position / (known.length - 1); });
  return ranks;
}

const number = (value: unknown) => value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);

/** The prediction for each posting, higher is likelier to score high; only the order within one search means anything. */
export function combinePredictedFit(
  rows: PredictionRow[],
  options: { titleSimilarity?: ReadonlyMap<string, number>; wanted?: WantedLevel | null } = {}
) {
  const wanted = options.wanted ?? null;
  const values: Record<Feature, Array<number | null>> = {
    // People like this person, else everyone who was scored on the posting.
    cf: rows.map(row => number(row.cf) ?? number(row.item_z)),
    cbf: rows.map(row => number(row.cbf)),
    cbfTop: rows.map(row => number(row.cbf_top)),
    title: rows.map(row => number(options.titleSimilarity?.get(row.role_id))),
    company: rows.map(row => number(row.company)),
    seniority: rows.map(row => {
      const band = seniorityBandOf(row.seniority_level);
      return wanted?.seniorityBand == null || band === null ? null : -Math.abs(band - wanted.seniorityBand);
    }),
    salary: rows.map(row => {
      const pay = annualSalaryKrw(row);
      const known = [pay.min, pay.max].filter((value): value is number => value !== null);
      const band = known.length ? salaryBandOf(known.reduce((sum, value) => sum + value, 0) / known.length) : null;
      // Pay at or above the wanted level is as good as it gets; only pay below it counts against a posting.
      return wanted?.salaryBand == null || band === null ? null : Math.min(band - wanted.salaryBand, 2.5);
    }),
  };
  const scores = rows.map(() => 0);
  for (const feature of Object.keys(WEIGHTS) as Feature[]) {
    const [weight, unknown] = WEIGHTS[feature];
    const ranks = ranksWithin(values[feature]);
    values[feature].forEach((value, index) => { scores[index] += weight * ranks[index] + (value === null ? unknown : 0); });
  }
  return new Map(rows.map((row, index) => [row.role_id, scores[index]]));
}

/**
 * The predicted order of a search's postings and how many scored postings the person has.
 * Reads only; `asOf` predicts a past search from what was known before it.
 */
export async function predictFit(args: {
  admin: TalentAdminClient;
  userId: string;
  roleIds: string[];
  titleSimilarity?: ReadonlyMap<string, number>;
  wanted?: WantedLevel | null;
  asOf?: string | null;
  scoresFrom?: string;
}) {
  if (!args.roleIds.length) return { scores: new Map<string, number>(), history: 0, withOthers: 0 };
  const rows = await executeSql<PredictionRow>(args.admin, predictedFitSql(args), args.roleIds.length);
  return {
    scores: combinePredictedFit(rows, args),
    history: Number(rows[0]?.history ?? 0),
    /** Postings someone else was already scored on. */
    withOthers: rows.filter(row => Number(row.others) > 0).length,
  };
}

/** The `keep` likeliest of `roleIds`; postings the prediction could not read come last, in the order given. */
export function likeliest(roleIds: string[], scores: ReadonlyMap<string, number>, keep: number) {
  return roleIds.map((id, index) => ({ id, index, score: scores.get(id) }))
    .sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity) || a.index - b.index)
    .slice(0, keep).map(item => item.id);
}

/** What a limited search did about its unscored postings; kept in the run's metrics and shown in its result (searchOutput.ts). */
export type ScoringFacts = {
  limit: number; unscored: number; scored: number; predictionMs: number;
  history?: number; withOthers?: number;
  /** Why everything was scored after all. */
  all?: "history" | "prediction_failed";
  /** Why the search's own order chose instead of the prediction (a limit that always holds). */
  inSearchOrder?: "history" | "prediction_failed";
  error?: string;
};

/**
 * Which of a limited search's unscored postings to score: the `limit` likeliest, or all of them (`chosen` null)
 * when the person has too few scores of their own to predict from, or when the prediction could not be read.
 * The search is worth more than the saving, so a failed prediction scores everything, as before the limit.
 * A search nobody asked for (`always`: the one that opens a periodic run) keeps its limit instead: the first
 * `limit` in the order the search returned them are scored.
 */
export async function chooseToScore(args: {
  unscored: string[]; limit: number; signal?: AbortSignal; always?: boolean;
  predict: () => Promise<Awaited<ReturnType<typeof predictFit>>>;
}): Promise<{ chosen: Set<string> | null; facts: ScoringFacts }> {
  const began = Date.now();
  const facts = (rest: Partial<ScoringFacts>): ScoringFacts =>
    ({ limit: args.limit, unscored: args.unscored.length, scored: args.unscored.length, predictionMs: Date.now() - began, ...rest });
  const unpredicted = (why: "history" | "prediction_failed", rest: Partial<ScoringFacts>) => {
    if (!args.always) return { chosen: null, facts: facts({ all: why, ...rest }) };
    const chosen = new Set(args.unscored.slice(0, args.limit));
    return { chosen, facts: facts({ scored: chosen.size, inSearchOrder: why, ...rest }) };
  };
  try {
    const predicted = await args.predict();
    if (predicted.history < HISTORY_FOR_PREDICTION) return unpredicted("history", { history: predicted.history });
    const chosen = new Set(likeliest(args.unscored, predicted.scores, args.limit));
    return { chosen, facts: facts({ scored: chosen.size, history: predicted.history, withOthers: predicted.withOthers }) };
  } catch (error) {
    args.signal?.throwIfAborted();
    return unpredicted("prediction_failed", { error: error instanceof Error ? error.message.slice(0, 300) : String(error) });
  }
}
