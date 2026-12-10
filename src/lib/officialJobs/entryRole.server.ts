import {
  parseOfficialJobSignupSourceSlug,
  readEntryOpportunity,
} from "@/lib/career/postOnboardingContext";
import { OFFICIAL_JOBS_ONBOARDING_INTENT_EVENT_TYPE } from "@/lib/officialJobs";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { fetchLatestTalentActivityEvent } from "@/lib/talentOnboarding/activityEvents";

/** Added to the entry record once the Role is saved; Harper's first turn reads that record. */
export const OFFICIAL_JOBS_ENTRY_ROLE_SAVED_RECORD =
  "At sign-up Harper saved this role to their Career opportunities for them to review. Nothing has been shared with or sent to the company.";

export type OfficialJobsEntryRoleSave =
  | { status: "saved"; recommendationId: string; roleId: string }
  | { status: "none" }
  | { status: "failed"; reason: string };

/**
 * A sign-up from a Harper-connected /jobs posting saves that Role to the person's
 * Career opportunities before Harper's first turn. They picked the posting, so the
 * card records their choice, not a Harper recommendation. It shares nothing; an
 * introduction still waits for their request. The entry record then says the Role
 * was saved, so the first turn starts from the card. A posting without an open
 * Harper Role (a multi-company posting, a closed or test-only Role) saves nothing.
 */
export async function saveOfficialJobsEntryRole(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  /** The entry's signup receipt (profile_submit), the user message the save comes from. */
  userMessageId: number;
}): Promise<OfficialJobsEntryRoleSave> {
  try {
    const intent = await fetchLatestTalentActivityEvent({
      admin: args.admin,
      conversationId: args.conversationId,
      eventType: OFFICIAL_JOBS_ONBOARDING_INTENT_EVENT_TYPE,
      userId: args.userId,
    });
    const slug = parseOfficialJobSignupSourceSlug(intent?.source);
    if (!intent || !slug) return { status: "none" };
    const entry = await readEntryOpportunity(
      { admin: args.admin, conversationId: args.conversationId, userId: args.userId },
      intent
    );
    const roleId = entry?.entryOpportunity?.verifiedActiveRoleId;
    if (!roleId) return { status: "none" };

    const recommendationId = await saveOfficialJobRole({
      admin: args.admin,
      userId: args.userId,
      roleId,
      operation: `official_jobs_entry:${args.userMessageId}`,
      source: {
        conversationId: args.conversationId,
        userMessageId: args.userMessageId,
        officialJobSlug: slug,
        via: "official_jobs_entry",
      },
    });

    if (!String(intent.summary ?? "").includes(OFFICIAL_JOBS_ENTRY_ROLE_SAVED_RECORD)) {
      const { error: recordError } = await (args.admin.from("talent_activity_events" as any) as any)
        .update({
          summary: [intent.summary, OFFICIAL_JOBS_ENTRY_ROLE_SAVED_RECORD].filter(Boolean).join(" "),
        })
        .eq("id", intent.id);
      if (recordError) {
        console.error("[official-jobs-entry] entry record update failed", recordError.message);
      }
    }
    return { status: "saved", recommendationId, roleId };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error("[official-jobs-entry] saving the entry role failed", reason);
    return { status: "failed", reason: reason.slice(0, 300) };
  }
}

/**
 * Saves a Harper-connected Role the person picked from a /jobs posting to their Career opportunities, as their pick
 * (not a Harper recommendation): it shares nothing, and an introduction still waits for their approval. Returns the
 * recommendation's id.
 */
export async function saveOfficialJobRole(args: {
  admin: TalentAdminClient;
  userId: string;
  roleId: string;
  /** Idempotency key of this save. */
  operation: string;
  /** Where the pick came from, kept with the recommendation. */
  source: Record<string, unknown>;
}): Promise<string> {
  const { data: opportunity, error } = await (args.admin.rpc as any)(
    "ensure_requested_internal_role_v1",
    {
      p_talent: args.userId,
      p_role: args.roleId,
      p_operation: args.operation,
      p_source: args.source,
    }
  );
  if (error) throw new Error(error.message);
  const recommendationId = String(opportunity?.recommendationId ?? "");
  if (!recommendationId) throw new Error("opportunity_unavailable");
  return recommendationId;
}
