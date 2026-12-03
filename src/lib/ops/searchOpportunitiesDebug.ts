import { randomUUID } from "node:crypto";
import { z } from "zod";
import { InternalApiError } from "@/lib/internalApi";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { rankScore, type Fit } from "@/lib/externalRecommendationsV2/contract";

export type SearchOpportunityRow = {
  kind: "role" | "company";
  /** role_id for a posting, company_workspace_id for a company. */
  id: string;
  company: string;
  title: string | null;
  homepage: string | null;
  rankScore: number;
  mutualFit: number | null;
  candidateInterest: number | null;
  companyInterest: number | null;
  constraintPass: number | null;
  /** Already recommended to this person; the agent's list leaves it out. */
  recommended: boolean;
};
export type SearchOpportunitiesDebugResponse = {
  input: SearchOpportunitiesDebugInput;
  status: string;
  runId: string | null;
  durationMs: number;
  rows: SearchOpportunityRow[];
  /** The run's own record: phase times, reused evaluations, failures. */
  metrics: Record<string, unknown> | null;
  /** The exact text the Career agent receives from this tool call. */
  modelOutput: string;
};

const texts = z.array(z.string().trim().min(1)).max(50);
// Harper's search_opportunities arguments (harper/tools/opportunities.ts), without goal: the page saves no search.
const inputSchema = z.object({
  talentId: z.string().uuid("사용자를 선택하세요."),
  titles: texts.optional(),
  keywords: texts.optional(),
  countries: texts.optional(),
  at: texts.optional(),
  about: z.string().trim().min(1).optional(),
  like: texts.optional(),
  named: texts.optional(),
  limit: z.number().int().min(1).max(1200).optional(),
});
export type SearchOpportunitiesDebugInput = z.infer<typeof inputSchema>;

const num = (value: unknown) => (typeof value === "number" ? value : null);

/** Runs the Career agent's search_opportunities as the selected user: retrieval, evaluation and the agent's text. */
export async function runSearchOpportunitiesDebug(raw: unknown): Promise<SearchOpportunitiesDebugResponse> {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) throw new InternalApiError(400, parsed.error.issues[0].message);
  const { talentId, ...args } = parsed.data;
  const { runSearch } = await import("@/lib/career/harper/tools/opportunities");
  const admin = getSupabaseAdmin();
  const began = Date.now();
  let result: Record<string, any>;
  try {
    // A fresh tool-call id starts a new run; identical evaluation inputs still reuse cached scores.
    result = (await runSearch(args, {
      admin, userId: talentId, toolCallId: `ops-external-search:${randomUUID()}`, preview: true,
    } as never, {})) as Record<string, any>;
  } catch (error) {
    // Matched by name: the tool module may be loaded apart from this one.
    if (error instanceof Error && error.name === "HarperToolInputError") throw new InternalApiError(400, error.message);
    throw error;
  }
  const runId = typeof result.runId === "string" ? result.runId : null;
  // The agent's text shows one page; the table reads every option this run evaluated.
  let evaluations: any[] = Array.isArray(result.evaluations) ? result.evaluations : [];
  let metrics: Record<string, unknown> | null = null;
  if (runId) {
    const { readExternalEvaluationResults } = await import("@/lib/career/matching/externalEvaluationResults");
    const [all, run] = await Promise.all([
      readExternalEvaluationResults({
        admin: admin as never, userId: talentId, runId, limit: null,
        includeRankingScore: true, includeCompanyResearch: false,
      }) as Promise<{ evaluations?: any[] }>,
      (admin as any).from("external_recommendation_runs").select("metrics").eq("id", runId).maybeSingle(),
    ]);
    evaluations = all.evaluations ?? evaluations;
    metrics = run.data?.metrics ?? null;
  }
  const rows: SearchOpportunityRow[] = evaluations
    .filter((row: any) => row.role_id || row.company_workspace_id)
    .map((row: any): SearchOpportunityRow => {
      const fit = (row.assessment?.fit ?? {}) as Partial<Fit>;
      const role = Boolean(row.role_id);
      return {
        kind: role ? "role" : "company",
        id: role ? row.role_id : row.company_workspace_id,
        company: (role ? row.publicEmployerName ?? row.role?.company_workspace?.company_name : row.company?.company_name)
          ?? row.company_workspace_id ?? "—",
        title: role ? row.role?.name ?? null : null,
        homepage: role ? null : row.company?.homepage_url ?? null,
        rankScore: typeof row.ranking_score === "number" ? row.ranking_score : rankScore(fit as Fit),
        mutualFit: num(fit.mutualFit),
        candidateInterest: num(fit.candidateInterest),
        companyInterest: num(fit.companyInterest),
        constraintPass: num(fit.constraintPass),
        recommended: Boolean(row.is_recommended),
      };
    })
    .sort((a, b) => b.rankScore - a.rankScore);
  const modelOutput = typeof result.modelOutput === "string" ? result.modelOutput : "";
  return {
    input: parsed.data,
    status: String(result.status ?? (result.ok ? "completed" : "unknown")),
    runId,
    durationMs: Date.now() - began,
    rows,
    metrics,
    modelOutput: modelOutput || JSON.stringify(result, null, 2),
  };
}
