import { careerExecutionEnvironment } from "../executionEnvironment";
import type { ExternalOperation, ExternalToolContext } from "../externalOperations/store";

// Past the chat request's 480s limit (api/talent/chat maxDuration), so the request that started a run has ended and
// the minute check is the only reader left.
const OBSERVE_AFTER_MS = 10 * 60_000;
const ABANDONED_AFTER_MS = 15 * 60_000;
/** Past the longest a provider browser lives (keepAlive at most 4 hours, browserUseAgents.createRun). */
const DISPATCH_UNKNOWN_AFTER_MS = 4 * 60 * 60_000;

/**
 * The minute check re-reads browser runs nobody is watching any more. A run whose chat request ended keeps its
 * last saved status until someone asks Browser Use again, so a finished run could stay "running" and the reply
 * waiting on it (an email reply especially) never resumed. Reading it here saves the real outcome; the existing
 * checkpoint recovery then resumes the waiting reply, and Harper tells the candidate what happened.
 */
export async function reconcileStaleBrowserRuns(scope: { admin: ExternalToolContext["admin"]; deadlineAt?: number }) {
  const { refreshBrowserExecution, closeUndispatchedBrowserRun } = await import("./tool");
  const now = Date.now();
  // Only this environment's runs (no recorded environment means production), filtered in the query so runs that
  // belong to a local or preview server never fill the page and starve production's own.
  const environment = careerExecutionEnvironment();
  let query = (scope.admin.from as any)("talent_external_operations").select("*")
    .eq("kind", "browser_run").in("status", ["reserved", "preparing", "capacity_wait", "running", "cancelling"])
    .lt("updated_at", new Date(now - OBSERVE_AFTER_MS).toISOString());
  query = environment === "production"
    ? query.or("request->>execution_environment.is.null,request->>execution_environment.eq.production")
    : query.eq("request->>execution_environment", environment);
  const { data, error } = await query.order("updated_at").limit(20);
  if (error) throw error;
  const observed = { refreshed: 0, closed: 0, failed: 0 };
  for (const row of (data ?? []) as ExternalOperation[]) {
    if (scope.deadlineAt && Date.now() >= scope.deadlineAt) break;
    const context = { admin: scope.admin, userId: row.user_id };
    try {
      // Never sent to Browser Use: a reservation, or a capacity wait whose retry nobody made (a retry updates the row).
      if (["reserved", "preparing", "capacity_wait"].includes(row.status)) {
        if (now - Date.parse(row.updated_at) < ABANDONED_AFTER_MS) continue;
        if ((await closeUndispatchedBrowserRun(context, row)).status === "cancelled") observed.closed += 1;
        continue;
      }
      const latest = await refreshBrowserExecution(context, row);
      if (latest.status !== row.status) observed.refreshed += 1;
    } catch (error) {
      const { BrowserUseHttpError } = await import("../simulation/browserUseAgents");
      if (error instanceof BrowserUseHttpError && error.status === 404) {
        // The provider has no record left to read, so the outcome stays unknown rather than "not submitted".
        const { updateOperation } = await import("../externalOperations/store");
        const failed = await updateOperation(context, row, { status: "failed", result: { ...row.result,
          summary: "Browser Use no longer has this run, so whether it entered or submitted anything is unknown.",
          evidence: [], needsUser: false, url: "", submitted: "unclear" } }).catch(() => null);
        // A terminal run releases its browser session the same way a read result does.
        if (failed) await refreshBrowserExecution(context, failed).catch(() => undefined);
        observed.refreshed += 1;
        continue;
      }
      observed.failed += 1;
      console.warn("[career] Stale browser run observation failed", { id: row.id, error: String(error) });
    }
  }
  if (!scope.deadlineAt || Date.now() < scope.deadlineAt)
    observed.closed += await closeUnknownDispatches(scope, environment, now).catch((error) => {
      console.warn("[career] Unknown browser dispatches not closed", { error: String(error) });
      return 0;
    });
  return observed;
}

/**
 * A run whose dispatch was cut off (12/1 and 12/7: 23 runs) never got a provider run id, so nothing can read it, and it
 * stayed "uncertain" (or "dispatching" when the request itself ended) for good: its browser could be neither handed
 * over nor closed, and its application could not be submitted again. Once any browser it might have started is long
 * gone, it is closed by what it could have done. A preparation submits nothing (no files, consents or final submit), so
 * it closes as not submitted. A submission may have gone in: it closes with an unclear receipt, the state a submit that
 * pressed the button without a confirmation has, so Harper tells the person and submits again only on their word.
 */
async function closeUnknownDispatches(scope: { admin: ExternalToolContext["admin"]; deadlineAt?: number }, environment: string, now: number) {
  const { refreshBrowserExecution } = await import("./tool");
  const { updateOperation } = await import("../externalOperations/store");
  let query = (scope.admin.from as any)("talent_external_operations").select("*")
    .eq("kind", "browser_run").in("status", ["dispatching", "uncertain"])
    .lt("updated_at", new Date(now - DISPATCH_UNKNOWN_AFTER_MS).toISOString());
  query = environment === "production"
    ? query.or("request->>execution_environment.is.null,request->>execution_environment.eq.production")
    : query.eq("request->>execution_environment", environment);
  const { data, error } = await query.order("updated_at").limit(10);
  if (error) throw error;
  let closed = 0;
  for (const row of (data ?? []) as ExternalOperation[]) {
    if (scope.deadlineAt && Date.now() >= scope.deadlineAt) break;
    // A run the provider took has its id and is read like any other.
    if (typeof row.provider_refs?.run_id === "string") continue;
    const context = { admin: scope.admin, userId: row.user_id };
    const submit = row.request?.mode === "execute";
    try {
      const latest = await updateOperation(context, row, submit
        ? { status: "completed", result: { summary: "Whether this submission reached a browser is unknown: its dispatch was cut off, and no record of it was left to read. It may have submitted the application.",
            evidence: [], needsUser: false, url: "", submitted: "unclear", dispatch_unknown: true } }
        : { status: "failed", result: { summary: "This preparation's dispatch was cut off and its browser is long gone. A preparation submits nothing, so nothing was submitted; prepare again if the application is still wanted.",
            evidence: [], needsUser: false, url: "", submitted: "no", dispatch_unknown: true } });
      closed += 1;
      // A finished run frees its browser the way a read result does.
      await refreshBrowserExecution(context, latest).catch((reconcileError) =>
        console.warn("[career] Browser of an unknown dispatch not released", { id: row.id, error: String(reconcileError) }));
    } catch (updateError) {
      console.warn("[career] Unknown browser dispatch not closed", { id: row.id, error: String(updateError) });
    }
  }
  return closed;
}
