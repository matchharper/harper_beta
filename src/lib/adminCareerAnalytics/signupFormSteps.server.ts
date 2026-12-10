import { supabaseServer } from "@/lib/supabaseServer";
import type { Database } from "@/types/database.types";
import {
  addJobsCardStep,
  isNewSignupScreensSignup,
  isSignupProgressPastName,
  JOBS_CARD_STEP_EVENT_TYPE,
  type SignupFormEvidence,
} from "@/lib/adminCareerAnalytics/signupFormSteps";

const PAGE_SIZE = 1000;
const IN_FILTER_CHUNK_SIZE = 300;

type JobsCardStepRow = Pick<
  Database["public"]["Tables"]["official_job_events"]["Row"],
  "user_id" | "created_at" | "metadata"
>;
// select("*"): onboarding_progress (migration 20261201130000) is not in the generated types yet.
type TalentSettingRow = Database["public"]["Tables"]["talent_setting"]["Row"];

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

async function readInChunks<T>(
  values: string[],
  loadPage: (values: string[], from: number, to: number) => PromiseLike<PageResult<T>>
) {
  const rows: T[] = [];
  for (let index = 0; index < values.length; index += IN_FILTER_CHUNK_SIZE) {
    const chunk = values.slice(index, index + IN_FILTER_CHUNK_SIZE);
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await loadPage(chunk, from, from + PAGE_SIZE - 1);
      if (error) throw new Error(error.message || "Failed to load rows");
      rows.push(...(data ?? []));
      if ((data ?? []).length < PAGE_SIZE) break;
    }
  }
  return rows;
}

/**
 * Adds what only sign-ups from 12/10 are counted on, read for them alone: their /jobs posting card steps
 * (official_job_events, by the account the step was logged or later tied to) and whether their sign-up progress
 * record is past the name (talent_setting.onboarding_progress).
 */
export async function addNewSignupScreensEvidence(
  evidenceByUserId: Map<string, SignupFormEvidence>
) {
  const userIds = Array.from(evidenceByUserId)
    .filter(([, evidence]) => isNewSignupScreensSignup(evidence.signupAt))
    .map(([userId]) => userId);
  if (userIds.length === 0) return;

  const [cardSteps, settings] = await Promise.all([
    readInChunks<JobsCardStepRow>(userIds, (ids, from, to) =>
      supabaseServer
        .from("official_job_events")
        .select("user_id,created_at,metadata")
        .eq("event_type", JOBS_CARD_STEP_EVENT_TYPE)
        .in("user_id", ids)
        .order("id", { ascending: true })
        .range(from, to)
    ),
    readInChunks<TalentSettingRow>(userIds, (ids, from, to) =>
      supabaseServer
        .from("talent_setting")
        .select("*")
        .in("user_id", ids)
        .order("user_id", { ascending: true })
        .range(from, to)
    ),
  ]);

  for (const row of cardSteps) {
    const evidence = evidenceByUserId.get(String(row.user_id ?? "").trim());
    if (evidence) addJobsCardStep(evidence, row.metadata, row.created_at);
  }
  for (const row of settings) {
    const evidence = evidenceByUserId.get(row.user_id);
    if (!evidence) continue;
    evidence.progressPastName = isSignupProgressPastName(
      "onboarding_progress" in row ? row.onboarding_progress : null
    );
  }
}
