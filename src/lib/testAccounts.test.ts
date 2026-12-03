import assert from "node:assert/strict";
import test from "node:test";
import { testRolesAllowSubmission } from "./testAccounts";

const ME = "11111111-1111-4111-8111-111111111111";
const FIXTURE = "https://fixture.example.test/simple";
const fixtureRole = (information: Record<string, unknown>) => ({ role_id: "r1", external_jd_url: FIXTURE, information });

test("a test account submits only to test-only Roles that list it, on their own site", () => {
  const listed = fixtureRole({ testOnly: true, testTalentIds: [ME] });
  assert.equal(testRolesAllowSubmission([listed], 1, ME), true);
  assert.equal(testRolesAllowSubmission([listed], 1, ME, `${FIXTURE}?step=2`), true);
  assert.equal(testRolesAllowSubmission([fixtureRole({ testOnly: "true", testTalentIds: [ME] })], 1, ME), true);

  // A real Role, an unlisted account, a missing Role, no Role, or another site stays refused.
  assert.equal(testRolesAllowSubmission([fixtureRole({ testTalentIds: [ME] })], 1, ME), false);
  assert.equal(testRolesAllowSubmission([fixtureRole({ testOnly: true, testTalentIds: ["someone-else"] })], 1, ME), false);
  assert.equal(testRolesAllowSubmission([listed], 2, ME), false);
  assert.equal(testRolesAllowSubmission([], 0, ME), false);
  assert.equal(testRolesAllowSubmission([listed], 1, ME, "https://jobs.ashbyhq.com/acme/1/application"), false);
  assert.equal(testRolesAllowSubmission([listed], 1, ME, "not a url"), false);
});
