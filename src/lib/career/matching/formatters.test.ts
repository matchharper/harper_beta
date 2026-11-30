import assert from "node:assert/strict";
import test from "node:test";
import { formatCareerMatchingResult } from "./formatters";

const READ_ADVICE = /read_recommended_opportunities|read_matching|read_companies|get_role_context|section=pool/;

test("matching results keep their facts without telling the agent what to read next", () => {
  const omitted = formatCareerMatchingResult({ evaluationsOmitted: true, evaluationCount: 42, evaluations: [] });
  assert.match(omitted, /Saved evaluations for this matching: 42\./);
  const page = formatCareerMatchingResult({ previouslyRecommendedOmitted: true, evaluationCount: 1, remainingEvaluationCount: 0,
    expiredRoleCount: 2, evaluations: [{ id: "e1", role_id: "r1", evaluated_at: "2026-11-20T00:00:00Z",
      role: { name: "Backend Engineer", company_workspace_id: "w1", company_workspace: { company_name: "Acme" } },
      assessment: { fit: { mutualFit: 80, candidateInterest: 70, companyInterest: 60 } } }] });
  assert.match(page, /Roles already recommended to this user are left out of these results\./);
  assert.match(page, /Expired or closed roles excluded: 2\./);
  // The listed roles are hiring: said once, at the top of the list.
  assert.equal(page.match(/roles are hiring/g)?.length, 1);
  assert.match(page, /^Evaluations \(roles are hiring\): showing 1 of 1/m);
  const internal = formatCareerMatchingResult({ source: "internal", runId: "run-1", status: "completed" });
  for (const text of [omitted, page, internal]) assert.doesNotMatch(text, READ_ADVICE);
});

test("a company opportunity alone is not called hiring", () => {
  const text = formatCareerMatchingResult({ evaluationCount: 1, remainingEvaluationCount: 0, expiredRoleCount: 0,
    evaluations: [{ id: "e2", role_id: null, company_workspace_id: "w2", evaluated_at: "2026-11-20T00:00:00Z",
      company: { company_workspace_id: "w2", company_name: "Robo", description: "Robotics" }, assessment: { fit: { mutualFit: 70 } } }] });
  assert.doesNotMatch(text, /roles are hiring/);
  assert.match(text, /\n  Company: Robotics/);
});
