import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOfficialJobsOneScreenHrefs,
  buildOfficialJobsOneScreenProgressHref,
  officialJobsOneScreenWideHref,
} from "@/components/jobs/oneScreenLinks";

test("builds the one screen's URLs from a plain posting URL", () => {
  assert.deepEqual(buildOfficialJobsOneScreenHrefs("/jobs/a-role", "/jobs/a-role"), {
    join: "/jobs/a-role?onescreen=1",
    similar: "/jobs/a-role?onescreen=1&mode=similar",
    posting: "/jobs/a-role",
  });
});

test("keeps the rest of the query and drops the hash", () => {
  const hrefs = buildOfficialJobsOneScreenHrefs(
    "/jobs/a-role",
    "/jobs/a-role?utm_source=linkedin&gtm=abc#about"
  );
  assert.equal(hrefs.join, "/jobs/a-role?utm_source=linkedin&gtm=abc&onescreen=1");
  assert.equal(
    hrefs.similar,
    "/jobs/a-role?utm_source=linkedin&gtm=abc&onescreen=1&mode=similar"
  );
  assert.equal(hrefs.posting, "/jobs/a-role?utm_source=linkedin&gtm=abc");
});

test("from the one screen itself, the posting link drops its params", () => {
  const hrefs = buildOfficialJobsOneScreenHrefs(
    "/jobs/a-role",
    "/jobs/a-role?onescreen=1&mode=similar&utm_source=linkedin"
  );
  assert.equal(hrefs.posting, "/jobs/a-role?utm_source=linkedin");
  assert.equal(hrefs.join, "/jobs/a-role?utm_source=linkedin&onescreen=1");
});

test("an applied member's progress opens their saved opportunities, on the Role when known", () => {
  assert.equal(buildOfficialJobsOneScreenProgressHref("role-1"), "/career/history?historyTab=saved&id=role-1");
  assert.equal(buildOfficialJobsOneScreenProgressHref(null), "/career/history?historyTab=saved");
});

test("a wide screen that opens the phone's card page goes to the posting with its card instead", () => {
  const postingHref = "/jobs/a-role?utm_source=mail";
  assert.equal(officialJobsOneScreenWideHref({ onescreenPage: true, wide: true, postingHref }), postingHref);
  // A phone (or tablet below lg) keeps the full-screen card; a posting page without ?onescreen=1 stays.
  assert.equal(officialJobsOneScreenWideHref({ onescreenPage: true, wide: false, postingHref }), null);
  assert.equal(officialJobsOneScreenWideHref({ onescreenPage: false, wide: true, postingHref }), null);
  // The address it goes to drops the card page's params and keeps the rest (buildOfficialJobsOneScreenHrefs).
  assert.equal(
    buildOfficialJobsOneScreenHrefs("/jobs/a-role", "/jobs/a-role?onescreen=1&utm_source=mail").posting,
    "/jobs/a-role?utm_source=mail"
  );
});
