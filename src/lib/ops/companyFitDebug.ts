import { randomUUID } from "node:crypto";
import { z } from "zod";
import { InternalApiError } from "@/lib/internalApi";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { rankScore, type Fit } from "@/lib/externalRecommendationsV2/contract";

export type CompanyFitRow = {
  companyWorkspaceId: string;
  name: string;
  homepage: string | null;
  openRoleCount: number | null;
  rankScore: number;
  mutualFit: number | null;
  candidateInterest: number | null;
  companyInterest: number | null;
  constraintPass: number | null;
  /** Already recommended to this person; the agent's list leaves it out. */
  recommended: boolean;
};
export type CompanyFitDebugResponse = {
  input: CompanyFitDebugInput;
  status: string;
  runId: string | null;
  durationMs: number;
  rows: CompanyFitRow[];
  /** The exact text the Career agent receives from this tool call. */
  modelOutput: string;
};

const names = z.array(z.string().trim().min(1)).max(50);
const inputSchema = z.object({
  talentId: z.string().uuid(),
  named: names.optional(),
  // The company-fit page's earlier field for `named`.
  companyNames: names.optional(),
  companies: z
    .object({
      about: z.string().trim().min(1).optional(),
      like: names.optional(),
      size: z.enum(["1-50", "51-1000", "1001+"]).optional(),
      places: z.array(z.string().trim().min(1)).optional(),
    })
    .optional(),
  evaluationLimit: z.number().int().min(1).max(1200).optional(),
  // How many options the agent's text shows; omitted, the tool's own page size.
  limit: z.number().int().min(1).max(1200).optional(),
});
export type CompanyFitDebugInput = z.infer<typeof inputSchema>;

const num = (value: unknown) => (typeof value === "number" ? value : null);

/** Runs the Career agent's own search_opportunities tool for companies only, as that user. */
export async function runCompanyFitDebug(raw: unknown): Promise<CompanyFitDebugResponse> {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) throw new InternalApiError(400, "후보자와 검색 조건을 확인해 주세요.");
  const { talentId, companies, evaluationLimit, limit } = parsed.data;
  const named = [...new Set([...(parsed.data.named ?? []), ...(parsed.data.companyNames ?? [])])];
  const { CAREER_AGENTIC_TOOLS } = await import("@/lib/career/generalTools");
  const admin = getSupabaseAdmin();
  const began = Date.now();
  const result = (await CAREER_AGENTIC_TOOLS.search_opportunities.execute!(
    {
      action: "search",
      ...(named.length ? { named } : {}),
      ...(companies && Object.keys(companies).length ? { companies } : {}),
      ...(evaluationLimit ? { evaluationLimit } : {}),
      ...(limit ? { limit } : {}),
    },
    // A fresh tool-call id starts a new run; identical evaluation inputs still reuse cached scores.
    { admin: admin as never, userId: talentId, toolCallId: `ops-company-fit:${randomUUID()}` }
  )) as Record<string, any>;
  const runId = typeof result.runId === "string" ? result.runId : null;
  // The agent's text shows one page; the table reads every company this run evaluated.
  let evaluations: any[] = Array.isArray(result.evaluations) ? result.evaluations : [];
  if (runId) {
    const { readExternalEvaluationResults } = await import("@/lib/career/matching/externalEvaluationResults");
    const all = (await readExternalEvaluationResults({
      admin: admin as never,
      userId: talentId,
      runId,
      limit: null,
      includeRankingScore: true,
      includeCompanyResearch: false,
    })) as { evaluations?: any[] };
    evaluations = all.evaluations ?? evaluations;
  }
  const rows: CompanyFitRow[] = evaluations
    .filter((row: any) => row.company_workspace_id && !row.role_id)
    .map((row: any) => {
      const fit = (row.assessment?.fit ?? {}) as Partial<Fit>;
      return {
        companyWorkspaceId: row.company_workspace_id,
        name: row.company?.company_name ?? row.company_workspace_id,
        homepage: row.company?.homepage_url ?? null,
        openRoleCount: num(row.company?.open_role_count),
        rankScore: typeof row.ranking_score === "number" ? row.ranking_score : rankScore(fit as Fit),
        mutualFit: num(fit.mutualFit),
        candidateInterest: num(fit.candidateInterest),
        companyInterest: num(fit.companyInterest),
        constraintPass: num(fit.constraintPass),
        recommended: Boolean(row.is_recommended),
      };
    })
    .sort((a: CompanyFitRow, b: CompanyFitRow) => b.rankScore - a.rankScore);
  // CAREER_AGENTIC_TOOLS already projects the result into the agent's text, including name matches.
  const modelOutput = typeof result.modelOutput === "string" ? result.modelOutput : "";
  return {
    input: { ...parsed.data, named },
    status: String(result.status ?? (result.ok ? "completed" : "unknown")),
    runId,
    durationMs: Date.now() - began,
    rows,
    modelOutput: modelOutput || JSON.stringify(result, null, 2),
  };
}
