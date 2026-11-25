import assert from "node:assert/strict";
import test from "node:test";
import type { TalentExperienceCompanyResolutionInput } from "@/lib/talentOnboarding/companyResolution";
import { resolveResumeExperienceCompaniesSafely } from "@/lib/talentOnboarding/profileIngestionCompanyResolution";

function experience(): TalentExperienceCompanyResolutionInput {
  return {
    company_name: "Example",
    company_location: null,
    company_id: null,
    company_link: null,
    company_logo: null,
  };
}

test("skips company resolution for LinkedIn-only ingestion", async () => {
  const experiences = [experience()];
  let calls = 0;

  const result = await resolveResumeExperienceCompaniesSafely({
    admin: null,
    experiences,
    hasResumeText: false,
    resolveCompanies: async () => {
      calls += 1;
      throw new Error("company resolver must not run");
    },
  });

  assert.equal(calls, 0);
  assert.strictEqual(result, experiences);
});

test("runs company resolution when resume text is present", async () => {
  const experiences = [experience()];
  let calls = 0;

  const result = await resolveResumeExperienceCompaniesSafely({
    admin: { source: "test" },
    experiences,
    hasResumeText: true,
    resolveCompanies: async (args) => {
      calls += 1;
      assert.equal(args.admin.source, "test");
      assert.strictEqual(args.experiences, experiences);
      return {
        diagnostics: [],
        experiences: args.experiences.map((item) => ({
          ...item,
          company_id: 42,
        })),
        summary: {
          exaCostUsd: 0,
          exaSearches: 0,
          llmCalls: 0,
          llmCostUsd: 0,
          llmInputTokens: 0,
          llmModel: "test",
          llmOutputTokens: 0,
          matched: 1,
          total: 1,
          unresolved: 0,
          wallTimeMs: 1,
        },
      };
    },
  });

  assert.equal(calls, 1);
  assert.equal(result[0].company_id, 42);
});

test("Harper runtime links only confident identity matches; legacy keeps the judge", async () => {
  const seen: Array<boolean | undefined> = [];
  const resolveCompanies = async (args: any) => {
    seen.push(args.enableLlmResolution);
    return {
      diagnostics: [],
      experiences: args.experiences,
      summary: {
        exaCostUsd: 0, exaSearches: 0, llmCalls: 0, llmCostUsd: 0, llmInputTokens: 0,
        llmModel: null, llmOutputTokens: 0, matched: 0, total: 1, unresolved: 1, wallTimeMs: 1,
      },
    };
  };
  const previous = process.env.CAREER_AGENT_RUNTIME;
  try {
    process.env.CAREER_AGENT_RUNTIME = "harper";
    await resolveResumeExperienceCompaniesSafely({ admin: {}, experiences: [experience()], hasResumeText: true, resolveCompanies });
    process.env.CAREER_AGENT_RUNTIME = "legacy";
    await resolveResumeExperienceCompaniesSafely({ admin: {}, experiences: [experience()], hasResumeText: true, resolveCompanies });
  } finally {
    if (previous === undefined) delete process.env.CAREER_AGENT_RUNTIME;
    else process.env.CAREER_AGENT_RUNTIME = previous;
  }
  assert.deepEqual(seen, [false, undefined]);
});
