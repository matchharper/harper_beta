import {
  resolveTalentExperienceCompanies,
  type TalentExperienceCompanyResolutionInput,
  type TalentExperienceCompanyResolutionResult,
} from "@/lib/talentOnboarding/companyResolution";
import { logger } from "@/utils/logger";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";

type CompanyResolutionRunner = <
  T extends TalentExperienceCompanyResolutionInput,
>(args: {
  admin: any;
  experiences: readonly T[];
  enableLlmResolution?: boolean;
}) => Promise<TalentExperienceCompanyResolutionResult<T>>;

// LinkedIn experiences carry the company's LinkedIn id and URL, which the
// resolver matches to company_db before any name-based step.
export async function resolveExperienceCompaniesSafely<
  T extends TalentExperienceCompanyResolutionInput,
>(args: {
  admin: any;
  experiences: T[];
  resolveCompanies?: CompanyResolutionRunner;
}): Promise<T[]> {
  try {
    const resolution = await (
      args.resolveCompanies ?? resolveTalentExperienceCompanies
    )({
      admin: args.admin,
      experiences: args.experiences,
      // Harper runtime: only identity matches link a company; an ambiguous
      // name stays unlinked instead of going to a separate judge model.
      ...(isHarperRuntime() ? { enableLlmResolution: false } : {}),
    });
    logger.log(
      "[TalentIngest] company resolution finished",
      resolution.summary
    );
    return resolution.experiences;
  } catch (error) {
    logger.log("[TalentIngest] company resolution failed open", {
      error: error instanceof Error ? error.message : String(error),
    });
    return args.experiences;
  }
}
