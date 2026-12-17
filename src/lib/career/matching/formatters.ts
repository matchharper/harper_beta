import { getLocalizedRoleSummaryContent } from "@/lib/companyRoles/summary";
import { normalizeCareerPromptLocale } from "../promptLocale";
import { formatLlmDateTime, formatLlmElapsed } from "@/lib/llm/promptDateTime";
import { formatPromptText } from "@/lib/llm/promptText";
import { FIT_RANKING_WEIGHTS, LEGACY_FIT_RANKING_WEIGHTS, rankScore, scoreForLlm } from "@/lib/externalRecommendationsV2/contract";
import { publishedPayText, shortEstimatedBaseSalary } from "@/lib/companyRoles/publishedCompensation";
import { seniorityText } from "@/lib/companyRoles/seniority";
import { careerOpportunityUrl } from "../opportunityLinks";
import { indentLines } from "../companies/card";
const list = (value: any) => (Array.isArray(value) ? value : []);
/** When a posting went up, with how long ago, so a fresh one reads as fresh: "2026-12-07 (3 days ago)". */
const postedText = (value: unknown) => {
  const ago = formatLlmElapsed(value);
  return `${formatLlmDateTime(value).slice(0, 10)}${ago ? ` (${ago})` : ""}`;
};
const brief = (value: any) =>
  list(value)
    .map((r) => `- ${r.ref ?? ""} ${r.label ?? ""}: ${r.content ?? ""}`)
    .join("\n");
/** The employer workspace of an evaluated role, or the evaluated company itself. */
export function evaluationEmployerId(evaluation: any): string | undefined {
  const id = evaluation?.role_id ? evaluation?.role?.company_workspace_id : evaluation?.company_workspace_id;
  return typeof id === "string" && id ? id : undefined;
}
/** Deliberately compact evidence projection. Raw receipts stay available to executors.
 * value.companyCards (employer workspace → card text, companies/card.ts) puts each employer's card
 * under its first evaluation. */
/** One weighted score when the fit has every input of rankScore; otherwise null. */
/** The fit a compact candidate shows Harper ("fit N"), or null when the assessment lacks a dimension. */
export function weightedFit(fit: any): number | null {
  const keys = ["mutualFit", "candidateInterest", "companyInterest", "constraintPass", ...("roleFit" in (fit ?? {}) ? ["roleFit"] : [])];
  return keys.every(key => typeof fit?.[key] === "number") ? scoreForLlm(rankScore(fit)) : null;
}
/** Public role facts by role, for compact items. */
type RoleFacts = { role_id: string; location_text?: string; work_mode?: string; external_jd_url?: string;
  seniority_level?: string | null; posted_at?: string | null } &
  Parameters<typeof publishedPayText>[0];

/**
 * options.compact is for a page of candidates in Harper's own input (periodic runs, recommendation requests): one
 * weighted score per option, the caveats once, each role's public facts on its item, and none of the list revisions,
 * run ids or cursors its tools take no argument for. options.continuesList is for a second page under one already
 * shown in the same input: what the scores mean is not said again.
 */
export function formatCareerMatchingResult(value: any, locale?: string | null, options: { roleIdsOnly?: boolean; compact?: boolean; continuesList?: boolean } = {}): string {
  const compact = Boolean(options.compact);
  if (typeof value?.modelOutput === "string") return value.modelOutput;
  if (Array.isArray(value?.stageUpdates)) return value.stageUpdates.map((item: any) =>
    item.error ? `${options.roleIdsOnly ? `Role ${item.roleId ?? "unavailable"}` : `Recommendation ${item.recommendationId ?? item.roleId}`}: stage unchanged; ${item.error}` :
      `${options.roleIdsOnly ? `Role ${item.roleId}` : `Recommendation ${item.recommendationId}; role ${item.roleId}`}; saved stage ${item.savedStage}; updated ${item.updatedAt}.`
  ).join("\n");
  // Harper-connected roles are screened on the company side; none of that screening reaches the model.
  if (value?.source === "internal") return "Harper-connected roles are screened privately; this result shows none of that screening.";
  if (value?.error && !value.runId)
    return `Matching operation failed: ${value.error}`;
  const lines: string[] = compact ? [] : ["Matching result (times: Asia/Seoul)."];
  const runs = list(value?.runs);
  const requestedRun = runs.find((run) => run.id === value?.runId);
  if (value?.runId && !requestedRun)
    lines.push(
      `Run ${value.runId}; status ${value.status}.`
    );
  if (value?.roleIds && !(options.roleIdsOnly && value?.action) && !(value.source === "external" && Array.isArray(requestedRun?.candidate_role_ids)))
    lines.push(
      value.source === "external" &&
        (value.evaluationCount !== undefined || value.evaluationReadError)
        ? `Search candidates: ${value.roleIds.length}.`
        : `Requested role IDs: ${value.roleIds.join(", ") || "none"}`
    );
  if (value?.profileId && !(requestedRun?.request?.profileId === value.profileId && requestedRun?.request?.profileRevision === value.profileRevision))
    lines.push(
      `Evaluation profile ${value.profileId}, revision ${value.profileRevision}.`
    );
  if (value?.matching && compact) {
    const m = value.matching;
    lines.push(`Search "${m.title}" (matchingId ${m.id})${typeof m.criteria?.scope === "string" && m.criteria.scope ? `: ${m.criteria.scope}` : "."}`);
  } else if (value?.matching) {
    const m = value.matching;
    lines.push(
      `Matching ${m.id}; ${m.title}; matching metadata revision: ${m.revision}; ${m.archived_at ? "archived" : "active"}.`,
      m.description ?? ""
    );
    if (m.criteria) {
      lines.push(
        "Frozen matching criteria:",
        typeof m.criteria === "string"
          ? m.criteria
          : brief(m.criteria.brief ?? m.criteria.searchBrief),
        m.criteria.scope ?? ""
      );
    }
  }
  if (value?.defaultListRevision != null)
    lines.push(`Default opportunity list (omit matchingId): expectedRevision: ${value.defaultListRevision}.`);
  if (value?.allListsRevision != null)
    lines.push(`All opportunity lists (allLists: true, omit matchingId): expectedRevision: ${value.allListsRevision}.`);
  for (const m of list(value?.matchings))
    lines.push(
      `- ${m.title} | matchingId: ${m.id}${m.listRevision != null ? ` | opportunity list expectedRevision: ${m.listRevision}` : ""} | matching metadata revision: ${m.revision} | ${m.archived_at ? "archived" : "active"} | ${m.description ?? ""}`
    );
  if (value?.listRevision != null && !compact) {
    const matchingId = value.matching?.id ?? value.matchingId;
    const target = value.allLists
      ? "All opportunity lists (allLists: true, omit matchingId)"
      : matchingId ? `Opportunity list (matchingId: ${matchingId})` : "Default opportunity list (omit matchingId)";
    lines.push(`${target}: expectedRevision: ${value.listRevision}.`);
  }
  if (value?.currentBrief)
    lines.push(
      "Current Search Brief (may differ from the frozen matching):",
      brief(value.currentBrief)
    );
  for (const m of list(value?.memberships))
    lines.push(
      `- ${m.role_id ? (options.roleIdsOnly ? `Role ${m.role_id}` : `Recommendation ${m.recommendation_id}; role ${m.role_id}`)
        : `${options.roleIdsOnly ? "" : `Recommendation ${m.recommendation_id}; `}company opportunity companyWorkspaceId ${m.company_workspace_id}`}; ${m.role?.name ?? m.company?.company_name ?? ""}; ${m.archived_at ? "previous" : "current"}; feedback ${m.recommendation?.feedback ?? "none"}; saved stage ${m.recommendation?.saved_stage ?? "none"}; ${m.explanation ?? ""}${!options.roleIdsOnly && m.original_recommendation_id && m.original_recommendation_id !== m.recommendation_id ? `; supersedes historical recommendation ${m.original_recommendation_id}` : ""}`
    );
  for (const r of runs) {
    lines.push(
      [
        `Run ${r.id}`,
        `status ${value?.runId === r.id ? value.status ?? r.status : r.status}`,
        `started ${formatLlmDateTime(r.created_at)}`,
        `evaluated ${list(r.evaluation_ids).length}/${list(r.candidate_role_ids).length + list(r.candidate_company_workspace_ids).length}`,
        r.request?.profileId ? `profile ${r.request.profileId}, revision ${r.request.profileRevision}` : null,
        r.error ? `error: ${r.error}` : null,
      ].filter(Boolean).join("; ")
    );
    if (
      value?.runId === r.id &&
      !value?.matching &&
      r.input_snapshot?.search_brief
    )
      lines.push(
        "Search Brief used for this run:",
        brief(r.input_snapshot.search_brief),
        r.input_snapshot.matching_scope ?? ""
      );
  }
  const evaluations = list(value?.evaluations);
  if (typeof value?.companyNameSearch === "string") lines.push(value.companyNameSearch);
  if (typeof value?.poolSummary === "string") lines.push(value.poolSummary);
  else if (value?.evaluationsOmitted && value?.evaluationCount !== undefined)
    lines.push(`Saved evaluations for this matching: ${value.evaluationCount}.`);
  else if (value?.evaluationCount !== undefined && compact && value.companyView)
    lines.push(`Companies${value.expiredRoleCount !== undefined && evaluations.some(e => e.role_id) ? " (roles are hiring)" : ""}: showing ${evaluations.length} of ${value.evaluationCount}, one option each (the company's best not yet recommended), ordered by fit times the company's weight in this list.`);
  else if (value?.evaluationCount !== undefined && compact)
    lines.push(`Evaluations${value.expiredRoleCount !== undefined && evaluations.some(e => e.role_id) ? " (roles are hiring)" : ""}: showing ${evaluations.length} of ${value.evaluationCount}, highest fit first.`);
  else if (value?.evaluationCount !== undefined)
    lines.push(
      // Closed roles are left out of a stored page (expiredRoleCount), so the listed roles are hiring.
      `Evaluations${value.expiredRoleCount !== undefined && evaluations.some(e => e.role_id) ? " (roles are hiring)" : ""}: showing ${evaluations.length} of ${value.evaluationCount}; ${value.remainingEvaluationCount} remaining after this page. Ordered by weighted fit (mutualFit ${Math.round(FIT_RANKING_WEIGHTS.mutualFit * 100)}%, candidateInterest ${FIT_RANKING_WEIGHTS.candidateInterest * 100}%, companyInterest ${FIT_RANKING_WEIGHTS.companyInterest * 100}%), highest first.${evaluations.some(e => e.assessment?.fit?.roleFit !== undefined) ? ` Older six-metric records retain mutualFit ${LEGACY_FIT_RANKING_WEIGHTS.mutualFit * 100}%, candidateInterest ${LEGACY_FIT_RANKING_WEIGHTS.candidateInterest * 100}%, companyInterest ${LEGACY_FIT_RANKING_WEIGHTS.companyInterest * 100}%, roleFit ${LEGACY_FIT_RANKING_WEIGHTS.roleFit * 100}%.` : ""}`
    );
  if (value?.previouslyRecommendedOmitted)
    lines.push("Roles already recommended to this user are left out of these results.");
  if (value?.expiredRoleCount !== undefined && !compact)
    lines.push(`Expired or closed roles excluded: ${value.expiredRoleCount}. Evaluation totals and remaining counts include only non-expired roles.`);
  if (value?.evaluationReadError)
    lines.push(
      `The stored run status above is unchanged, but its evaluation results could not be read: ${value.evaluationReadError}`
    );
  const criteriaSets: { roleId: string; criteria: any[] }[] = [];
  const criteriaSetByEvaluation = new Map<any, number>();
  for (const evaluation of evaluations) {
    const criteria = list(evaluation.assessment?.criteria);
    if (!criteria.length) continue;
    let index = criteriaSets.findIndex(set => set.roleId === evaluation.role_id &&
      set.criteria.length === criteria.length && set.criteria.every((item, i) =>
        item.name === criteria[i].name && item.criterionDefinition === criteria[i].criterionDefinition));
    if (index < 0) index = criteriaSets.push({ roleId: evaluation.role_id, criteria }) - 1;
    criteriaSetByEvaluation.set(evaluation, index + 1);
  }
  if (evaluations.length && compact && options.continuesList) { /* said above the first page */ }
  else if (evaluations.length && compact)
    lines.push(
      `fit is a private 0–100 judgment for your reasoning: mutual value ${Math.round(FIT_RANKING_WEIGHTS.mutualFit * 100)}%, their interest ${Math.round(FIT_RANKING_WEIGHTS.candidateInterest * 100)}%, the company's interest ${Math.round(FIT_RANKING_WEIGHTS.companyInterest * 100)}%, far lower when a stated constraint fails. Est. base is a model's rough prediction of base salary that may be far off; it is not employer-disclosed and leaves out bonus and equity.`
    );
  else if (evaluations.length)
    lines.push(
      "Private assessment (reasoning-only). Scores use 0–100, higher is stronger: candidateInterest/candidateFit = candidate-side fit; companyInterest/companyFit = employer-side fit; mutualFit = mutual value, including work capability in current external scoring; constraintPass = stated constraints. Older external records may include separate roleFit (work fit) and evidence coverage. Criterion labels are stored judgments, not hiring outcomes; missing scores were not assessed."
    );
  else if (Array.isArray(value?.evaluations))
    lines.push(`No evaluated roles in this result.${value.status === "completed" ? " This run has finished; it is not waiting for further evaluations." : ""}`);
  criteriaSets.forEach((set, index) => lines.push(
    `Criteria set ${index + 1}; role ${set.roleId}:`,
    ...set.criteria.map((criterion, i) => `criteria${i + 1}: ${criterion.name ?? ""}${criterion.criterionDefinition ? ` — ${criterion.criterionDefinition}` : ""}`)
  ));
  const cards = value?.companyCards && typeof value.companyCards === "object" ? value.companyCards as Record<string, unknown> : {};
  const roleFacts = new Map<string, RoleFacts>(list(value?.roleFacts).map((role: RoleFacts) => [role.role_id, role]));
  const carded = new Set<string>();
  for (const e of evaluations) {
    const a = e.assessment ?? {};
    const fit = a.fit ?? a;
    const employer = evaluationEmployerId(e);
    const card = employer && !carded.has(employer) && typeof cards[employer] === "string" ? cards[employer] as string : "";
    if (card) carded.add(employer!);
    if (compact) {
      const score = weightedFit(fit);
      const facts = e.role_id ? roleFacts.get(e.role_id) : undefined;
      const summary = e.role_id ? getLocalizedRoleSummaryContent(e.role?.summary, normalizeCareerPromptLocale(locale)) : null;
      const posted = facts ? publishedPayText(facts) : null;
      lines.push(
        e.role_id
          ? `- roleId ${e.role_id}: ${[e.publicEmployerName ?? e.role?.company_workspace?.company_name, e.role?.name].filter(Boolean).join(" / ") || "role details not included"}`
          : `- companyWorkspaceId ${e.company_workspace_id}: ${e.company?.company_name ?? "company details not included"}, the company itself as an opportunity${typeof e.company?.open_role_count === "number" ? ` (${e.company.open_role_count} open public roles when evaluated)` : ""}`,
        `  ${[score != null ? `fit ${score}` : "", `evaluated ${formatLlmDateTime(e.evaluated_at).slice(0, 10)}`,
          facts?.location_text, facts?.work_mode, facts ? seniorityText(facts) : "", facts?.posted_at ? `posted ${postedText(facts.posted_at)}` : "",
          e.role_id ? facts?.external_jd_url : e.company?.homepage_url].filter(Boolean).join(" · ")}`,
        summary ? `  ${summary}` : "",
        card ? indentLines(card) : !e.role_id && e.company?.description ? `  Company: ${e.company.description}` : "",
        posted ? `  Posted pay: ${formatPromptText(posted)}` : "",
        e.estimated_base_salary ? `  ${shortEstimatedBaseSalary(e.estimated_base_salary)}` : "",
        e.company_facts ? `  ${e.company_facts}` : "",
        score == null ? `  assessment: ${["mutualFit", "candidateInterest", "companyInterest", "roleFit", "constraintPass"]
          .filter(key => typeof fit[key] === "number").map(key => `${key}: ${scoreForLlm(fit[key])}`).join("; ") || "no numeric scores"}` : "",
      );
      continue;
    }
    lines.push(...(e.role_id ? [
      `- roleId: ${e.role_id}; evaluated ${formatLlmDateTime(e.evaluated_at)}`,
      `  info: ${[e.publicEmployerName ?? e.role?.company_workspace?.company_name, e.role?.name].filter(Boolean).join(" / ") || "role details not included"}`,
      `  Job summary: ${getLocalizedRoleSummaryContent(e.role?.summary, normalizeCareerPromptLocale(locale)) ?? "not available in the conversation language"}`,
      indentLines(card),
    ] : [
      `- companyWorkspaceId: ${e.company_workspace_id}; company opportunity (the company itself, whether or not a fitting role is posted); evaluated ${formatLlmDateTime(e.evaluated_at)}`,
      `  info: ${[e.company?.company_name, e.company?.homepage_url].filter(Boolean).join(" / ") || "company details not included"}`,
      // The card says what the company does now; without one, what the evaluation saw.
      card ? indentLines(card) : e.company?.description ? `  Company: ${e.company.description}` : "",
      typeof e.company?.open_role_count === "number"
        ? `  Open public roles when evaluated: ${e.company.open_role_count}`
        : "",
    ]),
      e.estimated_base_salary ? `  ${e.estimated_base_salary}` : "",
      `  assessment: ${["mutualFit", "candidateInterest", "companyInterest", "roleFit", "constraintPass", "candidateFit", "companyFit"]
        .filter(key => typeof fit[key] === "number").map(key => `${key}: ${scoreForLlm(fit[key])}`).join("; ") || "no numeric scores"}`,
      typeof fit.evidence === "string" ? `  Evidence coverage: ${fit.evidence}` : "",
      e.stage ? `  Stage ${e.stage}${a.decision ? `: ${a.decision}` : ""}` : "",
      ...["workScreen", "companyPracticalScreen", "candidatePracticalScreen", "practicalScreen"]
        .filter(key => typeof a[key] === "string").map(key => `  ${key}: ${a[key]}`),
      ...(criteriaSetByEvaluation.has(e) ? [
        `  Criteria set ${criteriaSetByEvaluation.get(e)}: ${list(a.criteria).map((c: any, i: number) => `criteria${i + 1}: ${c.label ?? "not recorded"}`).join("; ")}`,
      ] : []),
      e.source_profile_id ? `  Profile ${e.source_profile_id}; revision ${e.source_profile_revision}; evidence scope ${e.evidence_scope}.` : ""
    );
  }
  for (const publication of list(value?.coverage?.recommendations))
    lines.push(
      `${options.roleIdsOnly ? `Role ${publication.roleId}` : `Recommendation ${publication.recommendationId}; role ${publication.roleId}`}; ${publication.created ? "created" : "reused"}; feedback ${publication.feedback ?? "none"}; saved stage ${publication.savedStage ?? "none"}.`
    );
  for (const failure of list(value?.failures ?? value?.coverage?.failures))
    lines.push(`Incomplete role ${failure.roleId}: ${failure.error}`);
  if (value?.publicCompanyResearch) lines.push(value.publicCompanyResearch);
  if (value?.companyOverviews) lines.push(value.companyOverviews);
  if (typeof value?.searchWork === "string") lines.push(value.searchWork);
  for (const role of list(value?.coverage?.unavailableRoleIds))
    lines.push(`Role unavailable at execution: ${role}`);
  if (value?.error && requestedRun?.error !== value.error)
    lines.push(`Run error: ${value.error}`);
  if (value?.action)
    lines.push(
      options.roleIdsOnly
        ? `List operation ${value.action}; roleIds: ${list(value.roleIds).join(", ") || "none returned"}${list(value.companyWorkspaceIds).length ? `; companyWorkspaceIds: ${list(value.companyWorkspaceIds).join(", ")}` : ""}.${value.roleReadError ? ` ${value.roleReadError}` : ""}`
        : `List operation ${value.action}; recommendations: ${list(value.recommendationIds).join(", ") || "none"}.`
    );
  for (const key of [
    "nextCursor",
    "nextRunCursor",
    "evaluationCursor",
  ])
    if (value?.[key] != null && !compact)
      lines.push(`${key}: ${value[key]}`);
  const savedRoleIds = new Set<string>([
    ...list(value?.memberships).map(m => m.role_id),
    ...list(value?.coverage?.recommendations).map(r => r.roleId),
    ...list(value?.memberships).map(m => m.company_workspace_id),
    ...(value?.action ? [...list(value?.roleIds), ...list(value?.companyWorkspaceIds)] : []),
  ].filter((id): id is string => typeof id === "string" && Boolean(id)));
  for (const roleId of savedRoleIds)
    lines.push(`Career opportunity ${roleId}: ${careerOpportunityUrl(roleId)}`);
  for(const item of list(value?.opportunityReferences))
    lines.push(item.opportunityRef?`Opportunity reference: opportunity:${item.opportunityRef.id}`:`The existing recommendation write succeeded; its general reference is unavailable: ${item.error}`);
  if (typeof value?.workNote === "string" && value.workNote) lines.push(value.workNote);
  return lines.filter(Boolean).join("\n");
}
