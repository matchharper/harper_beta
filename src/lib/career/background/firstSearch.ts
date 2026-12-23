/**
 * The first saved search of someone Harper has never searched for, made before their default run, and for the message
 * that brings their first recommendations after signup (firstRecommendationsInput, runStart.ts).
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
import { v5 as uuidv5 } from "uuid";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { sqlLiteral } from "@/lib/sqlLiteral";
import { readPeriodicContact } from "../schedules/server";

/** True when the person has an active saved search with a finished run: a partial one (stopped at its time limit)
 * kept what it found, so it counts; searching again for it would make a second saved search. */
export async function hasSavedSearch(admin: TalentAdminClient, userId: string) {
  const [row] = await executeSql<{ found: boolean }>(admin, `SELECT EXISTS(
    SELECT 1 FROM public.talent_matchings m
    WHERE m.talent_id=${sqlLiteral(userId)}::uuid AND m.archived_at IS NULL
      AND EXISTS(SELECT 1 FROM public.external_recommendation_runs r WHERE r.matching_id=m.id AND r.status IN ('completed','partial'))
  ) AS found`, 1);
  return Boolean(row?.found);
}

/** A search of theirs still queued or running from the last day (a retried run, two replies at once), to join. */
export async function runningSearch(admin: TalentAdminClient, userId: string) {
  // The raw-SQL function adds LIMIT/OFFSET itself; a LIMIT in the query would be a syntax error there (#83).
  const [row] = await executeSql<{ operation_id: string; matching_id: string }>(admin, `SELECT r.operation_id, r.matching_id
    FROM public.external_recommendation_runs r
    JOIN public.talent_matchings m ON m.id=r.matching_id AND m.archived_at IS NULL
    WHERE r.talent_id=${sqlLiteral(userId)}::uuid AND r.status IN ('queued','running')
      AND r.created_at > now() - interval '1 day' AND r.operation_id IS NOT NULL
    ORDER BY r.created_at`, 1);
  return row ?? null;
}

/**
 * The same first search for everyone who starts it on the same Korean day: callers that both got past the checks
 * above join one saved search and one run instead of starting two. A later day gets new ones, so a failed search is
 * tried again.
 */
function firstSearchOperations(userId: string) {
  const day = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  return {
    matching: uuidv5(JSON.stringify(["career-first-search-matching", userId, day]), uuidv5.URL),
    search: uuidv5(JSON.stringify(["career-first-search", userId, day]), uuidv5.URL),
  };
}

type FirstSearchNeed = { needed: true; locale: string | null } | { needed: false; reason: "off" | "saved" };

/** Whether their first search is still to run: Harper may reach out to them on its own, and they have no saved search. */
async function firstSearchNeed(admin: TalentAdminClient, userId: string): Promise<FirstSearchNeed> {
  const [{ data: setting, error }, contact] = await Promise.all([
    (admin as any).from("talent_setting").select("preferred_locale").eq("user_id", userId).maybeSingle(),
    readPeriodicContact(admin, userId),
  ]);
  if (error) throw new Error(error.message);
  if (!contact.on) return { needed: false, reason: "off" };
  if (await hasSavedSearch(admin, userId)) return { needed: false, reason: "saved" };
  return { needed: true, locale: setting?.preferred_locale ?? null };
}

export async function needsFirstSearch(admin: TalentAdminClient, userId: string) {
  return (await firstSearchNeed(admin, userId)).needed;
}

/** What the run is told, from where the search stands when the wait ends; only a finished search has options to show. */
function searchOutcome(found: unknown, done: string) {
  const status = String((found as { status?: unknown })?.status ?? "");
  if (status === "queued" || status === "running")
    return { finished: false, fact: "Their first search started before this message and had not finished when it was due; its options will be in their saved search when it finishes. The search tools can read it then, or run another now." };
  if (status === "failed" || status === "cancelled")
    return { finished: false, fact: "Their first search ran before this and failed; whether there are candidates is unknown here. The search tools can run it now." };
  return { finished: true, fact: done };
}

/**
 * Runs their default search into a new saved search when they have none and want public opportunities; a search of
 * theirs already running is joined instead of started again. Returns what happened, as a fact for the run; a failure
 * leaves the run to start without candidates. deadlineAt bounds the wait (the first message after signup).
 */
export async function prepareFirstSearch(args: {
  admin: TalentAdminClient;
  userId: string;
  signal?: AbortSignal;
  deadlineAt?: number;
}): Promise<string> {
  const { admin, userId } = args;
  const need = await firstSearchNeed(admin, userId);
  if (!need.needed) return "";

  const running = await runningSearch(admin, userId);
  if (running) {
    const [{ requestExternalMatchingSearch }, { renderSearch }] = await Promise.all([
      import("@/lib/career/matching/externalSearch"),
      import("@/lib/career/matching/searchOutput"),
    ]);
    // The same operation joins the run already under way (externalSearch.ts executeRequestedSearch).
    const found = await requestExternalMatchingSearch({
      admin: admin as any, userId, operationId: running.operation_id, matchingId: running.matching_id,
      signal: args.signal, deadlineAt: args.deadlineAt,
    });
    const outcome = searchOutcome(found, "Before this run, their first search ran; its options are the candidates below.");
    const runId = (found as { runId?: string }).runId;
    if (runId && outcome.finished) await renderSearch(admin, { userId, runId, poolMatchingId: running.matching_id });
    return outcome.fact;
  }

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
  const language = String(need.locale ?? "").startsWith("en") ? "en" : "ko";
  const planned = await getSearchPlan({ admin: admin as any, userId, surface: "web", language, signal: args.signal }, loaded);
  const titles = planned.plan.roleTitles.slice(0, 3);
  const brief = (await fetchAllTalentContexts({ admin, userId, collection: "brief" }))
    .map(row => ({ ref: row.ref, label: row.label ?? row.key ?? "", content: row.content }));
  const operations = firstSearchOperations(userId);
  const created = await upsertMatching({
    admin, userId, operationId: operations.matching, action: "create",
    title: titles.join(" · ").slice(0, 80) || "Search",
    criteria: { brief, scope: (planned.plan as { searchIntentSummary?: string }).searchIntentSummary ?? "" },
  });
  const matchingId = (created as { matching?: { id?: string } }).matching?.id;
  if (!matchingId) throw new Error("The first search could not be saved");
  const found = await requestExternalMatchingSearch({
    admin: admin as any, userId, operationId: operations.search, matchingId,
    plan: planned.plan as never, kinds: ["postings"], targetSalaryKrw: planned.targetSalaryKrw ?? undefined,
    signal: args.signal, deadlineAt: args.deadlineAt,
  });
  const outcome = searchOutcome(found,
    `Before this run, Harper ran their first search from what it knows of them (titles: ${titles.join(", ")}); its options are the candidates below.`);
  const runId = (found as { runId?: string }).runId;
  // Numbers the options in the saved search, as a search Harper runs does.
  if (runId && outcome.finished) await renderSearch(admin, { userId, runId, poolMatchingId: matchingId });
  return outcome.fact;
}

/** How long the message with their first recommendations waits for the first search: above its 99th percentile (132 s, 12/01). */
const FIRST_RECOMMENDATIONS_SEARCH_MS = 150_000;

/**
 * The input of the message that brings someone's first recommendations after signup (Shaun 12/01): in chat, the
 * message of its own that follows Harper's first one; the first message itself when a saved search already has
 * options. Their first search runs here when it is still to run, and its options not yet recommended come with the
 * message. A search that fails or outlasts the wait leaves the message to say so rather than holding it back.
 */
export async function firstRecommendationsInput(args: {
  admin: TalentAdminClient;
  userId: string;
  signal?: AbortSignal;
}): Promise<string[]> {
  const saved = "A search of theirs has already run, so no new one ran for this message; its options not yet recommended are below.";
  const need = await firstSearchNeed(args.admin, args.userId).catch(() => null);
  const fact = need && !need.needed
    ? need.reason === "saved" ? saved
      : "Harper's default run is paused for them, so Harper does not search on its own and no search ran for this message."
    // Nothing back means the search was no longer needed by the time it was to start: one finished meanwhile.
    : (await prepareFirstSearch({ ...args, deadlineAt: Date.now() + FIRST_RECOMMENDATIONS_SEARCH_MS }).catch((error) => {
      console.warn("[career] first search not prepared for the first recommendations", { userId: args.userId, error: String(error) });
      return "Harper started their first search for this message, and it failed or did not finish in time; whether there are candidates is unknown here. The search tools can run it now.";
    })) || saved;
  const { data: setting } = await (args.admin as any).from("talent_setting").select("blocked_companies").eq("user_id", args.userId).maybeSingle();
  const { readCareerReengagementOpportunities } = await import("../reengagementOpportunities");
  const candidates = await readCareerReengagementOpportunities({
    admin: args.admin,
    userId: args.userId,
    blockedCompanies: Array.isArray(setting?.blocked_companies) ? setting.blocked_companies : [],
    heading: "## Their saved search, as this message starts (times: Asia/Seoul)",
  }).catch(() => "Their saved search could not be read here; the search tools can read it.");
  return [fact.replace("Before this run", "Before this message"), candidates].filter(Boolean);
}
