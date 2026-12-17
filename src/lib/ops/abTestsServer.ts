import "server-only";
import { buildOfficialJobsExperiment } from "./officialJobsExperiment";
import {
  OFFICIAL_JOBS_LAYOUT_ABTEST_A,
  OFFICIAL_JOBS_LAYOUT_ABTEST_B,
} from "@/lib/officialJobs/experiment";

import { isInternalEmail } from "@/lib/internalAccess";
import {
  type OpsAbTestKey,
  type OpsAbTestSummary,
  type OpsAbTestsResponse,
} from "@/lib/ops/abTests";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import type { Database } from "@/types/database.types";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";

const DAY_MS = 24 * 60 * 60 * 1_000;
const BATCH_SIZE = 1_000;
const CACHE_TTL_MS = 30_000;
const responseCache = new Map<
  string,
  { expiresAt: number; value: OpsAbTestsResponse }
>();

type LandingLogRow = Pick<
  Database["public"]["Tables"]["landing_logs"]["Row"],
  "abtest_type" | "created_at" | "id" | "local_id" | "type"
>;

function parseDays(value: unknown) {
  if (value === null || value === undefined || value === "") return 30;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return 30;
  return Math.min(180, Math.max(1, parsed));
}

function normalizeExclusionTerms(values: readonly string[]) {
  return Array.from(
    new Set(
      values
        .map((value) =>
          String(value ?? "")
            .trim()
            .toLowerCase()
        )
        .filter(Boolean)
        .slice(0, 50)
    )
  ).sort();
}

function shouldExcludeEmail(email: string | null | undefined, terms: string[]) {
  const normalizedEmail = String(email ?? "")
    .trim()
    .toLowerCase();
  return (
    isInternalEmail(normalizedEmail) ||
    terms.some((term) => normalizedEmail.includes(term))
  );
}

async function fetchLandingRows(startIso: string, abtestTypes: string[]) {
  const admin = getTalentSupabaseAdmin();
  const rows: LandingLogRow[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await admin
      .from("landing_logs")
      .select("id,local_id,type,created_at,abtest_type")
      .in("abtest_type", abtestTypes)
      .gte("created_at", startIso)
      .order("id", { ascending: true })
      .range(from, from + BATCH_SIZE - 1);

    if (error) throw new Error(error.message || "랜딩 실험 로그 조회 실패");
    const page = (data ?? []) as LandingLogRow[];
    rows.push(...page);
    if (page.length < BATCH_SIZE) break;
    from += BATCH_SIZE;
  }

  return rows;
}

export async function fetchOpsAbTests(args: {
  experiment: OpsAbTestKey;
  days?: unknown;
  excludedEmails?: readonly string[];
}) {
  const days = parseDays(args.days);
  // Persona test accounts are never counted, whatever the viewer excludes.
  const exclusionTerms = normalizeExclusionTerms([
    ...(args.excludedEmails ?? []),
    ...(await listTestTalentAccountEmails()),
  ]);
  const cacheKey = JSON.stringify({
    experiment: args.experiment,
    days,
    exclusionTerms,
  });
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const startIso = new Date(Date.now() - days * DAY_MS).toISOString();
  const experiment: OpsAbTestSummary = buildOfficialJobsExperiment(
    await fetchLandingRows(startIso, [
      OFFICIAL_JOBS_LAYOUT_ABTEST_A,
      OFFICIAL_JOBS_LAYOUT_ABTEST_B,
    ]),
    (email) => shouldExcludeEmail(email, exclusionTerms)
  );
  const value: OpsAbTestsResponse = {
    days,
    experiments: [experiment],
    generatedAt: new Date().toISOString(),
  };

  if (responseCache.size >= 24) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    value,
  });
  return value;
}
