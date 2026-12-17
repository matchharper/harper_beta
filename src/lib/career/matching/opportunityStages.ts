import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { ensureTalentOpportunityRecommendationForPostingRole, updateTalentOpportunityHistoryItem, type TalentOpportunityStageActor } from "@/lib/talentOpportunity";

const stages = ["saved", "applied", "connected", "offer", "closed", "hidden"] as const;

/** Reuse the Jobs UI executor: owned, current recommendations and idempotent activity. */
export async function setOpportunityStages(args: {
  admin: TalentAdminClient;
  userId: string;
  items?: Array<Record<string, unknown>>;
  /** harper: recorded from the conversation (set_stage); harper_submission: a browser run's confirmed receipt. */
  actor?: Extract<TalentOpportunityStageActor, "harper" | "harper_submission">;
}) {
  if (!args.items?.length) throw new Error("set_stage requires existing opportunity items");
  const stageUpdates = [];
  for (const item of args.items) {
    try {
      const savedStage = item.savedStage as typeof stages[number];
      if (!stages.includes(savedStage)) throw new Error("Invalid savedStage");
      if (!item.recommendationId && !item.roleId && !item.companyWorkspaceId)
        throw new Error("recommendationId, roleId or companyWorkspaceId is required");
      let query = (args.admin.from("talent_opportunity_recommendation") as any)
        .select("id,role_id,company_workspace_id").eq("talent_id", args.userId);
      if (item.recommendationId) query = query.eq("id", item.recommendationId);
      if (item.roleId) query = query.eq("role_id", item.roleId);
      if (item.companyWorkspaceId) query = query.eq("company_workspace_id", item.companyWorkspaceId);
      const { data: found, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(error.message);
      let data = found as { id: string; role_id: string | null; company_workspace_id: string | null } | null;
      // A posting not in their list yet enters it in that stage, as when they save it from a posting page
      // (a posting they applied to on their own, or one they want left out).
      if (!data && item.roleId && !item.recommendationId) {
        const id = await ensureTalentOpportunityRecommendationForPostingRole({ admin: args.admin, userId: args.userId, roleId: String(item.roleId) })
          .catch((cause: Error) => {
            if (cause.message === "internal_role_review_required")
              throw new Error("A Harper-connected role the person wants enters their list as a like or keep decision on its role ID, not through a stage.");
            throw cause;
          });
        data = { id, role_id: String(item.roleId), company_workspace_id: null };
      }
      if (!data) throw new Error("No opportunity of theirs points at this company, so there is no stage to record. Progress they made with it outside Harper is a fact about them (USER.md or the company's file); a company they want left out is blocked_companies in update_settings.");
      const receipt = await updateTalentOpportunityHistoryItem({
        admin: args.admin, userId: args.userId, opportunityId: data.id,
        action: "saved_stage", savedStage, stageActor: args.actor ?? "harper",
      });
      stageUpdates.push({ recommendationId: data.id, roleId: data.role_id ?? data.company_workspace_id, savedStage, updatedAt: receipt.updatedAt });
    } catch (error) {
      stageUpdates.push({ recommendationId: item.recommendationId, roleId: item.roleId,
        error: error instanceof Error ? error.message : String(error) });
    }
  }
  const failures = stageUpdates.filter(item => item.error).length;
  return { ok: failures === 0, status: failures === 0 ? "completed" : failures === stageUpdates.length ? "failed" : "partial", stageUpdates };
}
