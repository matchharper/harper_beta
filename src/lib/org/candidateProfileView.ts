import { v5 as uuidv5 } from "uuid";
import { isInternalDomainEmail } from "@/lib/internalAccess";
import type { getSupabaseAdmin } from "@/lib/server/candidateAccess";

// A stable primary key makes simultaneous opens and cross-channel retries atomic.
export function candidateProfileViewId(
  workspaceId: string,
  companyUserId: string,
  talentId: string
) {
  return uuidv5(
    JSON.stringify([
      "org_candidate_profile_first_view",
      workspaceId.toLowerCase(),
      companyUserId.toLowerCase(),
      talentId.toLowerCase(),
    ]),
    uuidv5.URL
  );
}

/** The candidate-visible record of a company opening their profile: one per role, whoever opened it. */
export function companyProfileViewedId(roleId: string, talentId: string) {
  return uuidv5(
    JSON.stringify(["company_profile_viewed", roleId.toLowerCase(), talentId.toLowerCase()]),
    uuidv5.URL
  );
}

/**
 * Someone whose introduction reached the company and still waits on its decision sees, in that opportunity's activity,
 * that the company opened their profile (Shaun 12/01). It says only that: never who opened it or how often. A view
 * after the company decided (moved them on, or ended it) records nothing. The audience trigger sets its text and keeps
 * it from the company; both it and the waiting check come with migration 20261201130000, and nothing is recorded
 * before that migration.
 */
async function recordCompanyProfileViewedForCandidate(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  roleId: string;
  talentId: string;
  workspaceId: string;
}) {
  const progress = args.admin.from("talent_progress") as any;
  const { data: intro, error } = await progress
    .select("recommendation_id, created_at")
    .eq("talent_id", args.talentId)
    .eq("role_id", args.roleId)
    .eq("kind", "intro_to_company")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!intro?.recommendation_id) return;
  const { data: waiting, error: waitingError } = await (args.admin.rpc as any)("career_introduction_waiting_v1", {
    p_rec: intro.recommendation_id, p_talent: args.talentId,
  });
  // Before the migration the check doesn't exist yet: record nothing.
  if (waitingError?.code === "PGRST202" || waitingError?.code === "42883") return;
  if (waitingError) throw waitingError;
  if (!waiting) return;
  const { error: upsertError } = await progress.upsert(
    {
      id: companyProfileViewedId(args.roleId, args.talentId),
      talent_id: args.talentId,
      role_id: args.roleId,
      recommendation_id: intro.recommendation_id ?? null,
      kind: "company_profile_viewed",
      text: "회사가 프로필을 열어봤어요.",
      metadata: { workspaceId: args.workspaceId, introducedAt: intro.created_at },
      open_to_company: false,
      open_to_talent: true,
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (upsertError) throw upsertError;
}

// Call only after the surface has authorized and displayed this candidate.
export async function recordCandidateProfileView(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  companyUserId: string;
  email: string | null | undefined;
  roleId: string;
  source: "web" | "slack";
  talentId: string;
  workspaceId: string;
}) {
  if (isInternalDomainEmail(args.email)) return;
  const { error } = await (args.admin.from("talent_progress") as any).upsert(
    {
      id: candidateProfileViewId(
        args.workspaceId,
        args.companyUserId,
        args.talentId
      ),
      company_user_id: args.companyUserId,
      talent_id: args.talentId,
      role_id: args.roleId,
      user_id: args.email,
      kind: "org_candidate_profile_first_view",
      text: "후보자 프로필을 처음 열람했습니다.",
      metadata: { workspaceId: args.workspaceId, source: args.source },
      open_to_company: false,
      open_to_talent: false,
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (error) throw error;
  // The candidate's own record is secondary: the company's view is already recorded above.
  await recordCompanyProfileViewedForCandidate(args).catch((viewError) =>
    console.error("[candidate-profile-view] candidate-visible view not recorded", {
      roleId: args.roleId,
      error: viewError instanceof Error ? viewError.message : String(viewError),
    })
  );
}
