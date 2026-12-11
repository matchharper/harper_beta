import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOfficialJobsCareerHref,
  buildOfficialJobsInitialChatDraft,
  buildOfficialJobsInitialChatMentionLabel,
  buildOfficialJobsJoinHref,
} from "@/lib/officialJobs";

const JOB = {
  companyName: "[Harper]",
  roleTitle: "Forward Deployed Engineer",
  slug: "harper-forward-deployed-engineer",
};

test("official job href carries company identity into Career", () => {
  assert.equal(
    buildOfficialJobsCareerHref(JOB),
    "/career?source=official_jobs&job=Forward+Deployed+Engineer&job_company=%5BHarper%5D&job_slug=harper-forward-deployed-engineer"
  );
});

test("official job href disambiguates the Harper company before the DB rename", () => {
  assert.equal(
    buildOfficialJobsCareerHref({
      ...JOB,
      companyName: "Harper",
    }),
    "/career?source=official_jobs&job=Forward+Deployed+Engineer&job_company=%5BHarper%5D&job_slug=harper-forward-deployed-engineer"
  );
});

test("official job sign-up href goes to /career/join and keeps the posting", () => {
  const careerHref = buildOfficialJobsCareerHref(JOB);
  const joinUrl = new URL(buildOfficialJobsJoinHref("lid-1", careerHref), "https://matchharper.com");

  assert.equal(joinUrl.pathname, "/career/join");
  assert.equal(joinUrl.searchParams.get("source"), "official_jobs");
  assert.equal(joinUrl.searchParams.get("lid"), "lid-1");
  assert.equal(joinUrl.searchParams.get("job_company"), "[Harper]");
  assert.equal(joinUrl.searchParams.get("job_slug"), JOB.slug);
  assert.equal(joinUrl.searchParams.has("next"), false);
});

test("Talk to Harper carries the exact linked role through sign-up", () => {
  const roleId = "11111111-1111-4111-8111-111111111111";
  const careerHref = buildOfficialJobsCareerHref({ ...JOB, roleId });
  const careerUrl = new URL(careerHref, "https://matchharper.com");
  const loginUrl = new URL(
    buildOfficialJobsJoinHref(null, careerHref),
    careerUrl.origin
  );

  assert.equal(careerUrl.searchParams.get("job_role_id"), roleId);
  assert.equal(loginUrl.searchParams.get("job_role_id"), roleId);
  assert.equal(
    new URL(buildOfficialJobsCareerHref(JOB), careerUrl.origin).searchParams.has(
      "job_role_id"
    ),
    false
  );
});

test("official job drafts ask about the selected role without asking for an introduction yet", () => {
  const draft = buildOfficialJobsInitialChatDraft(
    JOB.roleTitle,
    JOB.companyName,
    "ko"
  );
  // The introduction is the person's decision after Harper explains the role, not a prefilled request.
  assert.equal(
    draft,
    `${JOB.companyName}의 Forward Deployed Engineer 공고를 보고 왔어요. 어떤 자리인지 자세히 알려 주세요.`
  );
  assert.equal(
    draft.includes(
      buildOfficialJobsInitialChatMentionLabel(
        JOB.roleTitle,
        JOB.companyName,
        "ko"
      )
    ),
    true
  );
  assert.equal(
    buildOfficialJobsInitialChatDraft(
      JOB.roleTitle,
      JOB.companyName,
      "en"
    ),
    `I saw the Forward Deployed Engineer posting at ${JOB.companyName}. Tell me more about this role.`
  );
});

test("legacy official job links retain the role-only chat draft", () => {
  assert.equal(
    buildOfficialJobsInitialChatDraft("Forward Deployed Engineer", null, "ko"),
    "Forward Deployed Engineer 공고를 보고 왔어요. 어떤 자리인지 자세히 알려 주세요."
  );
});

test("official job chat mention wraps the full visible opportunity phrase", () => {
  assert.equal(
    buildOfficialJobsInitialChatMentionLabel(
      JOB.roleTitle,
      JOB.companyName,
      "ko"
    ),
    "Forward Deployed Engineer"
  );
  assert.equal(
    buildOfficialJobsInitialChatMentionLabel(
      JOB.roleTitle,
      JOB.companyName,
      "en"
    ),
    "Forward Deployed Engineer"
  );
});

test("postings without a Harper Role ask Harper to find opportunities like them", () => {
  const draft = buildOfficialJobsInitialChatDraft(JOB.roleTitle, JOB.companyName, "ko", false);
  assert.equal(draft.includes(buildOfficialJobsInitialChatMentionLabel(JOB.roleTitle, JOB.companyName, "ko")), true);
  assert.doesNotMatch(draft, /연결해주세요/);
  assert.doesNotMatch(buildOfficialJobsInitialChatDraft(JOB.roleTitle, null, "en", false), /introduce/);
});
