/**
 * The first saved search of someone Harper has never searched for, made before their default run.
 *
 * The default run starts from the candidates not yet recommended in their saved search (redesign README 6.5;
 * research_notes/harper-agent-redesign/periodic-run-input-design.md: finding happens before the run, choosing and
 * telling inside it). Someone who never answered Harper's first message, or never asked for a search, has no saved
 * search, so the run started from nothing and Harper ended it quietly (evaluation S07, S11). The user decided on
 * 2026-11-25 that Harper looks for them anyway, from what it knows.
 *
 * Nothing here judges meaning in code: the person's saved default search plan is the planner's own (getSearchPlan,
 * the same plan earlier recommendations used, reused while their context is unchanged), the search is the one
 * Harper's search tool runs, and the run's Harper decides what, if anything, to bring them.
 */
import { randomUUID } from "node:crypto";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { sqlLiteral } from "@/lib/sqlLiteral";

/** True when the person has an active saved search with a completed run. */
export async function hasSavedSearch(admin: TalentAdminClient, userId: string) {
  const [row] = await executeSql<{ found: boolean }>(admin, `SELECT EXISTS(
    SELECT 1 FROM public.talent_matchings m
    WHERE m.talent_id=${sqlLiteral(userId)}::uuid AND m.archived_at IS NULL
      AND EXISTS(SELECT 1 FROM public.external_recommendation_runs r WHERE r.matching_id=m.id AND r.status='completed')
  ) AS found`, 1);
  return Boolean(row?.found);
}

/**
 * Runs their default search into a new saved search when they have none and want public opportunities.
 * Returns what happened, as a fact for the run; a failure leaves the run to start without candidates.
 */
export async function prepareFirstSearch(args: {
  admin: TalentAdminClient;
  userId: string;
  signal?: AbortSignal;
}): Promise<string> {
  const { admin, userId } = args;
  const { data: setting, error } = await (admin as any).from("talent_setting")
    .select("get_external_recommendation,status,preferred_locale").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (setting?.get_external_recommendation === false || setting?.status === "stopped") return "";
  if (await hasSavedSearch(admin, userId)) return "";

  const [{ loadExternalContext }, { getSearchPlan }, { upsertMatching }, { requestExternalMatchingSearch }, { renderSearch }, { fetchAllTalentContexts }] =
    await Promise.all([
      import("@/lib/externalRecommendationsV2/context"),
      import("@/lib/externalRecommendationsV2/engine"),
      import("@/lib/career/matching/store"),
      import("@/lib/career/matching/externalSearch"),
      import("@/lib/career/matching/searchOutput"),
      import("@/lib/talentOnboarding/talentContexts"),
    ]);
  const loaded = await loadExternalContext(admin as any, userId);
  const language = String(setting?.preferred_locale ?? "").startsWith("en") ? "en" : "ko";
  const planned = await getSearchPlan({ admin: admin as any, userId, surface: "web", language, reuseDefault: true, signal: args.signal }, loaded);
  const titles = planned.plan.roleTitles.slice(0, 3);
  const brief = (await fetchAllTalentContexts({ admin, userId, collection: "brief" }))
    .map(row => ({ ref: row.ref, label: row.label ?? row.key ?? "", content: row.content }));
  const created = await upsertMatching({
    admin, userId, operationId: randomUUID(), action: "create",
    title: titles.join(" · ").slice(0, 80) || "Search",
    criteria: { brief, scope: (planned.plan as { searchIntentSummary?: string }).searchIntentSummary ?? "" },
  });
  const matchingId = (created as { matching?: { id?: string } }).matching?.id;
  if (!matchingId) throw new Error("The first search could not be saved");
  const found = await requestExternalMatchingSearch({
    admin: admin as any, userId, operationId: randomUUID(), matchingId,
    plan: planned.plan as never, kinds: ["postings"], targetSalaryKrw: planned.targetSalaryKrw ?? undefined,
    signal: args.signal,
  });
  const runId = (found as { runId?: string }).runId;
  // Numbers the options in the saved search, as a search Harper runs does.
  if (runId) await renderSearch(admin, { userId, runId, poolMatchingId: matchingId });
  return `Before this run, Harper ran their first search from what it knows of them (titles: ${titles.join(", ")}); its options are the candidates below.`;
}
