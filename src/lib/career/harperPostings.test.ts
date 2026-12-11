import assert from "node:assert/strict";
import test from "node:test";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { describeHarperPosting, harperJobsRole, harperJobsSlug } from "./harperPostings";
import { saveJobPosting } from "./saveJobPosting";

const roleId = "ea81f97d-e7e3-4748-b245-0ad2825f3057";
const jobs = [
  { slug: "pear-vc-backed-ai-agent-startup-founding-forward-deployed-engineer", company_name: "Pear VC-backed AI Agent Startup",
    role_title: "Founding Forward Deployed Engineer", role_id: roleId, is_on_linkedin: true },
  { slug: "no-role-posting", company_name: "Fast-Growing Startups", role_title: "Backend Engineer", role_id: null, is_on_linkedin: true },
];

function fakeAdmin(open = true) {
  const rpcs: string[] = [];
  const admin = {
    from(table: string) {
      assert.equal(table, "official_jobs", "a Harper posting reads only Harper's postings");
      const filters: Array<[string, unknown]> = [];
      const q: Record<string, unknown> = {
        select: () => q, order: () => q, limit: () => q,
        eq: (column: string, value: unknown) => { filters.push([column, value]); return q; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({
          data: jobs.filter(job => filters.every(([column, value]) => column === "is_published" || (job as Record<string, unknown>)[column] === value)),
          error: null,
        }).then(resolve),
      };
      return q;
    },
    rpc: async (name: string) => {
      rpcs.push(name);
      assert.equal(name, "career_resource_direct_available_v1", "nothing is imported");
      return { data: open, error: null };
    },
  } as unknown as TalentAdminClient;
  return { admin, rpcs };
}

test("Harper /jobs URLs are recognised with or without a locale segment; other pages are not", () => {
  assert.equal(harperJobsSlug("https://matchharper.com/jobs/abc"), "abc");
  assert.equal(harperJobsSlug("https://www.matchharper.com/en/jobs/abc/"), "abc");
  assert.equal(harperJobsSlug("https://matchharper.com/career"), null);
  assert.equal(harperJobsSlug("https://example.com/jobs/abc"), null);
});

test("saving a Harper /jobs page names its Harper-connected role instead of importing it", async () => {
  const { admin } = fakeAdmin();
  const result = await saveJobPosting({ admin, talentId: "me", url: `https://matchharper.com/jobs/${jobs[0].slug}` });
  assert.equal(result.ok, false);
  assert.equal((result as { code?: string }).code, "harper_posting");
  assert.match(result.modelOutput, new RegExp(`Pear VC-backed AI Agent Startup · Founding Forward Deployed Engineer \\(roleId: ${roleId}\\)`));
});

test("a /jobs role that is not open to the person is not named", async () => {
  const { admin } = fakeAdmin(false);
  assert.deepEqual(await harperJobsRole(admin, "me", `https://matchharper.com/jobs/${jobs[0].slug}`),
    { job: { slug: jobs[0].slug, companyName: jobs[0].company_name, roleTitle: jobs[0].role_title, roleId: undefined } });
  const text = await describeHarperPosting(admin, "me", `https://matchharper.com/jobs/${jobs[0].slug}`);
  assert.match(text ?? "", /no Harper-connected role open to this person/);
});

test("a LinkedIn job Harper posted lists Harper's LinkedIn postings with their roles, without importing", async () => {
  const { admin } = fakeAdmin();
  const url = "https://kr.linkedin.com/jobs/view/founding-forward-deployed-engineer-seoul-at-a-pear-vc-backed-ai-agent-startup-at-harper-4494321338";
  const text = await describeHarperPosting(admin, "me", url);
  assert.match(text ?? "", /LinkedIn job Harper posted/);
  assert.match(text ?? "", new RegExp(`/jobs/${jobs[0].slug} \\(roleId: ${roleId}\\)`));
  assert.match(text ?? "", /no-role-posting \(no Harper-connected role\)/);
});

test("another company's LinkedIn job is not Harper's when LinkedIn is not read", async () => {
  const { admin } = fakeAdmin();
  assert.equal(await describeHarperPosting(admin, "me", "https://www.linkedin.com/jobs/view/4494321338/", false), null);
  assert.equal(await describeHarperPosting(admin, "me", "https://example.com/jobs/1"), null);
});
