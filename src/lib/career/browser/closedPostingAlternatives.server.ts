import type { ExternalOperation, ExternalToolContext } from "../externalOperations/store";
import { browserRunStop } from "./stops";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Stages past offering: already applied, in touch, decided or hidden. */
const TAKEN_STAGES = new Set(["applied", "connected", "offer", "closed", "hidden"]);
const LIMIT = 5;

/**
 * Open postings most like one that turned out closed, already evaluated for this person: the same search's other
 * scored postings, nearest company first (similarOpportunities.server.ts, the list under an opened posting). The reply
 * that tells them it closed can bring these at once. 11/24-12/07: of 33 applications whose posting turned out
 * closed, 6 replies brought similar open ones, and most people answered by asking for others. Nothing new is
 * evaluated, so this is one read. Empty when the posting was never evaluated for them or nothing like it is open.
 */
export async function similarOpenPostingsFact(
  context: Pick<ExternalToolContext, "admin" | "userId">,
  roleRefs: readonly unknown[],
): Promise<string> {
  const roleIds = roleRefs.map(String).filter((id) => UUID.test(id));
  if (!roleIds.length) return "";
  const { fetchSimilarOpportunities } = await import("@/lib/career/similarOpportunities.server");
  const named = new Set(roleIds.map((id) => id.toLowerCase()));
  for (const roleId of roleIds.slice(0, 3)) {
    let similar: Awaited<ReturnType<typeof fetchSimilarOpportunities>>;
    try {
      similar = await fetchSimilarOpportunities({ admin: context.admin, userId: context.userId, targetId: roleId, targetKind: "role" });
    } catch (error) {
      console.warn("[career-browser] Similar open postings unavailable", { roleId, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const lines = similar
      .filter(({ opportunity }) => !named.has(opportunity.roleId.toLowerCase())
        && !TAKEN_STAGES.has(String(opportunity.savedStage ?? "")) && opportunity.feedback !== "negative")
      .slice(0, LIMIT)
      .map(({ opportunity, fitScore }) => `- ${opportunity.companyName} · ${opportunity.title}`
        + `${opportunity.location ? ` (${opportunity.location})` : ""}: role ${opportunity.roleId}, fit ${fitScore}`);
    if (lines.length)
      return ["Open postings most like it among those already evaluated for them, closest first:", ...lines].join("\n");
  }
  return "";
}

/** The same, for a finished run that found its posting closed; empty for any other run. */
export async function closedRunAlternatives(
  context: Pick<ExternalToolContext, "admin" | "userId">,
  run: ExternalOperation,
): Promise<string> {
  if (run.kind !== "browser_run" || run.status !== "completed" || browserRunStop(run.result) !== "posting_closed") return "";
  // A fact to add, never a reason for the run's own result to fail.
  return similarOpenPostingsFact(context, Array.isArray(run.request.role_refs) ? run.request.role_refs : []).catch(() => "");
}
