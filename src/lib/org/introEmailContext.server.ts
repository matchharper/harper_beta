import { parseCareerPromptLocale } from "@/lib/career/promptLocale";
import { resolveRoleSharedMaterials } from "@/lib/career/roleMaterials/store";
import type { OrgIntroEmailContext } from "@/lib/org/introEmail";
import { buildOrgIntroCandidateProfessionalSummary } from "@/lib/org/introEmailProfessionalSummary";

/**
 * What Harper's introduction mail is written from, read the same way when the
 * company accepts a connection and when the mail is replayed for review
 * (scripts/evalOrgIntroEmail.ts). Only material both people may see goes in:
 * the profile the person shared, the company and Role descriptions, and what
 * Harper already sent the company on the person's behalf. The company's own
 * acceptance memo and evaluation stay with the company.
 */
export async function loadOrgIntroEmailContext(args: {
  admin: any;
  bookingLink: boolean;
  candidate: { email: string; name: string | null; talentId: string };
  companyUser: { name: string; role: string | null };
  fitReasons: string[];
  recommendationId: string;
  role: { description: string | null; name: string; role_id: string };
  workspace: {
    company_description: string | null;
    company_name: string;
    company_workspace_id: string;
    pitch: string | null;
  };
}): Promise<OrgIntroEmailContext> {
  const sharedMaterial = await resolveRoleSharedMaterials({
    admin: args.admin,
    userId: args.candidate.talentId,
    roleId: args.role.role_id,
    workspaceId: args.workspace.company_workspace_id,
    recommendationId: args.recommendationId,
  });
  const [talentSettingResult, experienceResult, introductionResult] =
    await Promise.all([
      args.admin
        .from("talent_setting")
        .select("preferred_locale, setting_locale")
        .eq("user_id", args.candidate.talentId)
        .maybeSingle(),
      sharedMaterial?.profile_snapshot
        ? Promise.resolve({
            data: sharedMaterial.profile_snapshot.talentExperiences,
            error: null,
          })
        : args.admin
            .from("talent_experiences")
            .select("company_name, role, start_date, end_date, description")
            .eq("talent_id", args.candidate.talentId)
            .order("start_date", { ascending: false, nullsFirst: false }),
      // The introduction and later updates Harper sent the company for this
      // person; replies to the company's messages are acknowledgements.
      args.admin
        .from("agent_contact_messages")
        .select("body")
        .eq("recommendation_id", args.recommendationId)
        .eq("direction", "to_company")
        .is("reply_to_id", null)
        .is("cancelled_at", null)
        .order("created_at", { ascending: true }),
    ]);
  if (talentSettingResult.error) throw talentSettingResult.error;
  if (experienceResult.error) throw experienceResult.error;
  if (introductionResult.error) throw introductionResult.error;

  const text = (value: unknown) => String(value ?? "").trim();
  const settings = talentSettingResult.data;
  return {
    bookingLink: args.bookingLink,
    candidateIntroductions: ((introductionResult.data ?? []) as Array<{ body: unknown }>)
      .map((row) => text(row.body))
      .filter(Boolean),
    candidateName: text(args.candidate.name) || args.candidate.email.split("@")[0],
    candidateProfessionalSummary: buildOrgIntroCandidateProfessionalSummary(
      ((experienceResult.data ?? []) as any[]).map((experience) => ({
        companyName: experience.company_name,
        description: experience.description,
        endDate: experience.end_date,
        role: experience.role,
        startDate: experience.start_date,
      }))
    ),
    companyName: args.workspace.company_name,
    companySummary:
      [args.workspace.company_description, args.workspace.pitch]
        .map(text)
        .find(Boolean) || null,
    companyUserName: args.companyUser.name,
    companyUserRole: args.companyUser.role,
    connectionEvidence: args.fitReasons,
    locale:
      parseCareerPromptLocale(
        settings?.setting_locale ?? settings?.preferred_locale
      ) ?? "ko",
    roleSummary: text(args.role.description) || null,
    roleTitle: args.role.name,
    senderName: "Harper",
  };
}
