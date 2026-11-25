import { EXTERNAL_MEASUREMENT_VERSION } from "./measurement";
import { dayKey } from "./calendar";
import { randomUUID } from "node:crypto";
import { send } from "@vercel/queue";
import { after } from "next/server";
import { z } from "zod";
import {
  getTalentSupabaseAdmin,
  type TalentAdminClient,
} from "../talentOnboarding/admin";
import { fetchTalentPostingCardsByRoleIds } from "../talentOpportunity";
import { updateRun } from "./runs";

export const DAILY_EXTERNAL_TOPIC = "career-daily-external-v1";

export async function publishDailyRun(runId: string, dispatchKey = runId) {
  if (
    process.env.HARPER_LOCAL_E2E === "1" &&
    process.env.NODE_ENV === "development"
  ) {
    after(() => processDailyRun({ runId }));
    return;
  }
  await send(
    DAILY_EXTERNAL_TOPIC,
    { runId },
    { idempotencyKey: `daily-external:${dispatchKey}`, retentionSeconds: 86400 }
  );
}
export async function startDailyRun(
  admin: TalentAdminClient,
  userId: string,
  timeZone: string,
  locale: string
) {
  // Career's original agent now owns proactive search and list publication.
  // Keep this compatibility export for old clients without producing new daily runs.
  void admin; void userId; void timeZone; void locale;
  return;

}
/** Harper's periodic run reads the saved candidates and chooses what to recommend
 * (README 6.5), so this engine's plan, summary and rank no longer select a daily list.
 * A daily run left from before closes as skipped; evaluation scoring stays in use. */
export const DAILY_SELECTION_RETIRED = "periodic_harper_run_selects";

export async function processDailyRun(
  message: unknown,
  admin = getTalentSupabaseAdmin()
) {
  const { runId } = z.object({ runId: z.string().uuid() }).parse(message);
  const token = randomUUID();
  const { data, error } = await admin.rpc(
    "claim_daily_external_run" as never,
    { p_run_id: runId, p_token: token } as never
  );
  if (error) throw new Error(error.message);
  const run = data as any;
  if (!run?.id) return;
  const { error: patchError } = await (
    admin.from("external_recommendation_runs" as never) as any
  )
    .update({
      status: "skipped",
      finished_at: new Date().toISOString(),
      metrics: { skipped: DAILY_SELECTION_RETIRED, measurementVersion: EXTERNAL_MEASUREMENT_VERSION },
    })
    .eq("id", runId)
    .eq("lease_token", token);
  if (patchError) throw new Error(patchError.message);
}
export async function dispatchDailyRuns(admin = getTalentSupabaseAdmin()) {
  const { data, error } = await (
    admin.from("external_recommendation_runs" as never) as any
  )
    .select("id")
    .eq("surface", "daily")
    .in("status", ["queued", "running"])
    .or(
      `lease_expires_at.is.null,lease_expires_at.lte.${new Date().toISOString()}`
    )
    .limit(50);
  if (error) throw new Error(error.message);
  for (const run of data ?? [])
    await updateRun(admin, run.id, {
      status: "skipped",
      finished_at: new Date().toISOString(),
      metrics: { skipped: DAILY_SELECTION_RETIRED },
    });
  return { dispatched: 0, skipped: data?.length ?? 0 };
}
export async function dailySnapshot(
  admin: TalentAdminClient,
  userId: string,
  timeZone: string,
  locale: string
) {
  const today = dayKey(timeZone);
  // All completed recommendation surfaces feed the same today-only task spotlight.
  const { data, error } = await (
    admin.from("external_recommendation_runs" as never) as any
  )
    .select(
      "id,status,role_ids,surface,day_key,created_at,finished_at,lease_expires_at"
    )
    .eq("talent_id", userId)
    .gte("created_at", new Date(Date.now() - 48 * 3600000).toISOString())
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const runs = (data ?? []).filter((r: any) =>
    r.surface === "daily"
      ? r.day_key === today
      : dayKey(timeZone, new Date(r.finished_at ?? r.created_at)) === today
  );
  const running = runs.some(
    (r: any) =>
      r.surface === "daily" &&
      r.status === "running" &&
      r.lease_expires_at != null &&
      new Date(r.lease_expires_at).getTime() > Date.now()
  );
  const roleIds = [
    ...new Set<string>(
      runs
        .filter((r: any) => r.status === "completed")
        .flatMap((r: any) => r.role_ids)
    ),
  ].slice(0, 5);
  const cards = await fetchTalentPostingCardsByRoleIds({
    admin,
    userId,
    locale,
    roleIds,
  });
  return {
    day: today,
    timeZone,
    running,
    roles: cards.map((c) => ({
      roleId: c.roleId,
      companyName: c.companyName,
      companyLogoUrl: c.companyLogoUrl,
      roleTitle: c.title,
    })),
  };
}
