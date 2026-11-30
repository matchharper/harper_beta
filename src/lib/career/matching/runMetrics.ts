import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { matchingTable } from "./store";

const writing = new Map<string, Promise<void>>();

/**
 * Adds keys to a search run's stored metrics after the search itself has saved them. Receipts that finish
 * later (salary estimates, the matching ledger, tool times) come from separate work, so each merges into what
 * is stored instead of replacing it, one at a time per run. With a lease token, only that execution writes.
 */
export function mergeRunMetrics(admin: TalentAdminClient, runId: string, patch: Record<string, unknown>,
  options: { leaseToken?: string } = {}) {
  const next = (writing.get(runId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const runs = () => matchingTable(admin, "external_recommendation_runs");
    const current = await runs().select("metrics").eq("id", runId).maybeSingle();
    if (current.error) throw new Error(current.error.message);
    if (!current.data) return;
    const stored = (current.data as { metrics?: Record<string, unknown> }).metrics;
    const update = runs().update({ metrics: { ...(stored ?? {}), ...patch } }).eq("id", runId);
    const { error } = await (options.leaseToken ? update.eq("lease_token", options.leaseToken) : update);
    if (error) throw new Error(error.message);
  });
  writing.set(runId, next);
  return next.finally(() => { if (writing.get(runId) === next) writing.delete(runId); });
}
