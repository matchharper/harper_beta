import assert from "node:assert/strict";
import test from "node:test";
import { buildJobsOneScreenExperiment, type JobsOneScreenBrowserRow } from "./jobsOneScreenExperiment";
import { JOBS_ONESCREEN_AB_SQL, JOBS_ONESCREEN_COMPANY_SQL } from "./jobsOneScreenExperiment.sql";

const row = (patch: Partial<JobsOneScreenBrowserRow>): JobsOneScreenBrowserRow => ({
  anonymous_id: "b1",
  arm: "A",
  first_at: "2026-11-26T01:00:00.000Z",
  talk_click: false,
  card_account: false,
  card_name: false,
  card_material: false,
  card_consent: false,
  card_submit_click: false,
  similar_open: false,
  signed_up: false,
  had_account: false,
  submitted: false,
  intro_new: false,
  intro_any: false,
  similar_requested: false,
  emails: [],
  ...patch,
});

const metric = (summary: ReturnType<typeof buildJobsOneScreenExperiment>, arm: 0 | 1, prefix: string) =>
  summary.variants[arm].summaryMetrics?.find((item) => item.label.startsWith(prefix));

/** What the summary cell shows: the big line, then the small one. */
const cell = (summary: ReturnType<typeof buildJobsOneScreenExperiment>, arm: 0 | 1, prefix: string) => {
  const item = metric(summary, arm, prefix);
  return [item?.displayValue, item?.detail].filter(Boolean).join(" | ");
};

test("each step shows who stayed and who left out of the step before, for both arms", () => {
  const summary = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: () => false,
    rows: [
      row({ anonymous_id: "a1", talk_click: true, signed_up: true, submitted: true, intro_new: true, intro_any: true }),
      row({ anonymous_id: "a2", talk_click: true }),
      row({ anonymous_id: "a3" }),
      row({ anonymous_id: "a4", had_account: true, intro_any: true }),
      row({ anonymous_id: "b1", arm: "B", card_account: true, signed_up: true, submitted: true }),
      row({ anonymous_id: "b2", arm: "B", similar_requested: true, similar_open: true }),
    ],
  });
  assert.equal(summary.title, "Acme 공고화면 A/B");
  // The member (a4) is not part of the sign-up funnel: a row of its own.
  assert.equal(summary.variants[0].sampleCount, 3);
  assert.equal(summary.variants[1].sampleCount, 2);
  assert.equal(metric(summary, 0, "1.")?.value, 3);
  assert.equal(metric(summary, 0, "1.")?.format, "count");
  assert.equal(cell(summary, 0, "1."), "3 (100.0%)");
  assert.equal(metric(summary, 0, "2.")?.value, 2 / 3);
  assert.equal(cell(summary, 0, "2."), "2 남음 (66.7%) | 1 빠짐 (33.3%)");
  assert.equal(metric(summary, 0, "3.")?.value, 0.5);
  assert.equal(cell(summary, 0, "3."), "1 남음 (50.0%) | 1 빠짐 (50.0%)");
  assert.equal(metric(summary, 0, "5.")?.label, "5. Acme에 소개가 나감");
  assert.equal(metric(summary, 0, "5.")?.value, 1);
  assert.equal(metric(summary, 0, "따로: 이미 회원")?.value, 1);
  assert.equal(metric(summary, 0, "따로: 이미 회원")?.detail, "그중 소개 1");
  assert.deepEqual(summary.variants[0].primary, { numerator: 1, denominator: 3, rate: 1 / 3 });
  // B's card account button counts as pressing the sign-up button; b2 stopped at 1 but asked for similar postings.
  assert.equal(metric(summary, 1, "2.")?.value, 0.5);
  assert.equal(cell(summary, 1, "2."), "1 남음 (50.0%) | 1 추천받기 (50.0%) · 0 빠짐 (0.0%)");
  assert.equal(metric(summary, 1, "따로: 비슷한")?.value, 0.5);
  assert.deepEqual(summary.variants[1].primary, { numerator: 1, denominator: 2, rate: 0.5 });
  // Ended 12/10 and kept on /ops as ended, with the card (B) for everyone since.
  assert.equal(summary.status, "ended");
  assert.equal(summary.allocation, "B · 한 화면 100%");
});

test("with several companies the card names them all and counts an introduction to the company of an opened posting", () => {
  const summary = buildJobsOneScreenExperiment({
    companyNames: ["Acme", " Beta ", ""],
    excludeEmail: () => false,
    rows: [row({ anonymous_id: "a1", talk_click: true, signed_up: true, submitted: true, intro_new: true, intro_any: true })],
  });
  assert.equal(summary.title, "Acme·Beta 공고화면 A/B");
  assert.equal(metric(summary, 0, "5.")?.label, "5. 본 공고의 회사에 소개가 나감");
  assert.match(String(metric(summary, 0, "5.")?.description), /본 공고의 회사: 그 브라우저가 연 A\/B 공고의 회사/);
  assert.match(String(metric(summary, 0, "1.")?.description), /Acme·Beta 공고 상세를 처음 연 순간/);
  assert.match(summary.caveat, /^2026-12-10에 실험을 끝냈어요\./);
  assert.match(summary.caveat, /Acme·Beta 공고를 처음 본 때부터 실험이 끝날 때까지/);
  // One company reads as before, without the extra line.
  const one = buildJobsOneScreenExperiment({ companyNames: ["Acme"], excludeEmail: () => false, rows: [row({})] });
  assert.doesNotMatch(String(metric(one, 0, "5.")?.description), /본 공고의 회사/);
});

test("an introduction counts only for a company whose A/B posting the browser opened", () => {
  assert.doesNotMatch(JOBS_ONESCREEN_AB_SQL, /\bab_roles\b/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /viewed as materialized \(\s*select distinct m\.anonymous_id, v\.company_workspace_id/);
  assert.match(
    JOBS_ONESCREEN_AB_SQL,
    /join viewed w on w\.anonymous_id = a\.anonymous_id and w\.company_workspace_id = c\.company_workspace_id/
  );
  // The card's names: one per company, in the rollout's order.
  assert.match(JOBS_ONESCREEN_COMPANY_SQL, /distinct on \(r\.company_workspace_id\)/);
  assert.match(JOBS_ONESCREEN_COMPANY_SQL, /order by array_position\(string_to_array\(\$1::text, ','\)::uuid\[\], x\.company_workspace_id\)/);
});

test("steps arm A does not have show 없음, never 0", () => {
  const summary = buildJobsOneScreenExperiment({ companyNames: ["Acme"], excludeEmail: () => false, rows: [row({})] });
  const similar = metric(summary, 0, "따로: 비슷한");
  assert.equal(similar?.value, null);
  assert.equal(similar?.displayValue, "없음");
  assert.ok(summary.variants[0].metrics.every((item) => item.displayValue === "없음" && item.value === null));
  // B has the card: with no browser yet its cells read 0, not 없음.
  assert.ok(summary.variants[1].metrics.every((item) => item.displayValue === "0"));
  assert.equal(summary.status, "ended");
});

test("excluded addresses and unknown arms are left out", () => {
  const summary = buildJobsOneScreenExperiment({
    companyNames: [],
    excludeEmail: (email) => email.endsWith("@staff.test"),
    rows: [
      row({ anonymous_id: "x1", emails: ["someone@staff.test"], signed_up: true }),
      row({ anonymous_id: "x2", arm: "C" }),
      row({ anonymous_id: "x3", first_at: "not a date" }),
    ],
  });
  assert.equal(summary.variants[0].sampleCount, 0);
  assert.equal(summary.variants[1].sampleCount, 0);
  assert.equal(summary.status, "ended");
  assert.equal(summary.title, "링크드인 공고화면 A/B");
});

test("the queries take the workspaces as a parameter and name no company", () => {
  for (const sql of [JOBS_ONESCREEN_AB_SQL, JOBS_ONESCREEN_COMPANY_SQL]) {
    assert.match(sql, /string_to_array\(\$1::text, ','\)::uuid\[\]/);
    assert.doesNotMatch(sql, /[0-9a-f]{8}-[0-9a-f]{4}-/);
  }
  assert.match(JOBS_ONESCREEN_AB_SQL, /\$2::timestamptz/);
  // A reserved word as a CTE name breaks the whole query.
  assert.doesNotMatch(JOBS_ONESCREEN_AB_SQL, /\bsimilar as \(/);
});

test("a one-screen account that never submitted still counts as a sign-up, timed by auth.users", () => {
  const first = "2026-11-26T01:00:00.000Z";
  const summary = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: (email) => email.endsWith("@staff.test"),
    pendingAccounts: new Map([
      ["u-new", { createdAt: "2026-11-26T01:05:00.000Z", email: "new@example.com" }],
      ["u-old", { createdAt: "2026-10-01T00:00:00.000Z", email: "old@example.com" }],
      ["u-staff", { createdAt: "2026-11-26T01:05:00.000Z", email: "me@staff.test" }],
    ]),
    rows: [
      row({ anonymous_id: "b1", arm: "B", first_at: first, card_account: true, pending_user_ids: ["u-new"] }),
      row({ anonymous_id: "b2", arm: "B", first_at: first, pending_user_ids: ["u-old"] }),
      row({ anonymous_id: "b3", arm: "B", first_at: first, pending_user_ids: ["u-staff"] }),
      row({ anonymous_id: "b4", arm: "B", first_at: first, pending_user_ids: ["u-unknown"] }),
    ],
  });
  // b3 is left out by its auth address; b2 had an account before (a member); b4's account could not be read.
  assert.equal(summary.variants[1].sampleCount, 2);
  assert.equal(cell(summary, 1, "3."), "1 남음 (100.0%) | 0 추천받기 (0.0%) · 0 빠짐 (0.0%)");
  assert.equal(metric(summary, 1, "따로: 이미 회원")?.value, 1);
  assert.equal(metric(summary, 1, "따로: 이미 회원")?.detail, "그중 소개 0");
  // Without auth.users the same rows are viewers only.
  const without = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: () => false,
    rows: [row({ anonymous_id: "b1", arm: "B", pending_user_ids: ["u-new"] })],
  });
  assert.equal(without.variants[1].primary.numerator, 0);
});

test("after the A/B ended nothing counts: an account made later is no arm's, but its address still leaves staff out", () => {
  const first = "2026-12-09T01:00:00.000Z";
  const ended_at = "2026-12-10T07:30:00.000Z";
  const summary = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: (email) => email.endsWith("@staff.test"),
    now: Date.parse("2026-12-20T00:00:00.000Z"),
    pendingAccounts: new Map([
      ["u-before", { createdAt: "2026-12-09T02:00:00.000Z", email: "before@example.com" }],
      ["u-after", { createdAt: "2026-12-12T00:00:00.000Z", email: "after@example.com" }],
      ["u-staff", { createdAt: "2026-12-12T00:00:00.000Z", email: "me@staff.test" }],
    ]),
    rows: [
      row({ anonymous_id: "a1", first_at: first, ended_at, pending_user_ids: ["u-before"] }),
      row({ anonymous_id: "a2", first_at: first, ended_at, pending_user_ids: ["u-after"] }),
      row({ anonymous_id: "a3", first_at: first, ended_at, pending_user_ids: ["u-staff"] }),
    ],
  });
  // a3 is left out by an address made after the end; a2's later sign-up does not count for A.
  assert.equal(summary.variants[0].sampleCount, 2);
  assert.deepEqual(summary.variants[0].primary, { numerator: 1, denominator: 2, rate: 0.5 });
  // The watched days stop at the end (1.3 days), not at now.
  assert.match(String(metric(summary, 0, "1.")?.description), /지켜본 기간: A 평균 1\.3일/);
  // The query cuts every outcome off at the end, and still links accounts and addresses from every row.
  assert.match(JOBS_ONESCREEN_AB_SQL, /ended as \(\s*select max\(v\.created_at\) as at\s*from views v/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /where o\.after_view and o\.before_end/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /where l\.account_at <= x\.at/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /and m\.created_at <= x\.at/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /and c\.created_at <= x\.at/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /bool_or\(not q\.is_test and q\.before_end\)/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /union all select l\.anonymous_id, l\.email from links l/);
});

test("a later step reached without the earlier one recorded counts for both, so 남음 + 빠짐 is the step before", () => {
  const summary = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: () => false,
    rows: [
      row({ anonymous_id: "a1", talk_click: true, signed_up: true }),
      row({ anonymous_id: "a2", talk_click: true }),
      row({ anonymous_id: "a3", signed_up: true }),
    ],
  });
  assert.equal(cell(summary, 0, "2."), "3 남음 (100.0%) | 0 빠짐 (0.0%)");
  assert.equal(cell(summary, 0, "3."), "2 남음 (66.7%) | 1 빠짐 (33.3%)");
  // An intro with no form recorded still sits inside 4 (and 3, 2).
  const intro = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: () => false,
    rows: [row({ anonymous_id: "a1", intro_new: true }), row({ anonymous_id: "a2" })],
  });
  const kept = ["2.", "3.", "4.", "5."].map((step) => cell(intro, 0, step));
  assert.deepEqual(kept, [
    "1 남음 (50.0%) | 1 빠짐 (50.0%)",
    "1 남음 (100.0%) | 0 빠짐 (0.0%)",
    "1 남음 (100.0%) | 0 빠짐 (0.0%)",
    "1 남음 (100.0%) | 0 빠짐 (0.0%)",
  ]);
});

test("in B, someone who stopped at a step but asked for similar postings is 추천받기, not 빠짐", () => {
  const summary = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: () => false,
    rows: [
      row({ anonymous_id: "b1", arm: "B", similar_requested: true }),
      row({ anonymous_id: "b2", arm: "B" }),
      row({ anonymous_id: "b3", arm: "B", card_account: true, similar_requested: true }),
      row({ anonymous_id: "b4", arm: "B", card_account: true, signed_up: true, similar_requested: true }),
      row({ anonymous_id: "b5", arm: "B", talk_click: true }),
      row({ anonymous_id: "a1", similar_requested: true }),
    ],
  });
  // Step 2: 5 viewed, 3 pressed, b1 asked for similar, b2 left with nothing.
  assert.equal(cell(summary, 1, "2."), "3 남음 (60.0%) | 1 추천받기 (20.0%) · 1 빠짐 (20.0%)");
  // Step 3: b3 pressed, did not sign up, asked for similar; b5 left; b4 signed up (and asked too, so 남음).
  assert.equal(cell(summary, 1, "3."), "1 남음 (33.3%) | 1 추천받기 (33.3%) · 1 빠짐 (33.3%)");
  // Step 4: b4 signed up but sent nothing, after asking for similar.
  assert.equal(cell(summary, 1, "4."), "0 남음 (0.0%) | 1 추천받기 (100.0%) · 0 빠짐 (0.0%)");
  // A has no such button: its split stays 남음 · 빠짐.
  assert.equal(cell(summary, 0, "2."), "0 남음 (0.0%) | 1 빠짐 (100.0%)");
  assert.equal(cell(summary, 1, "따로: 비슷한"), "3 (60.0%)");
});

test("each summary row has one description for both arms, since the table shows the first arm's", () => {
  const summary = buildJobsOneScreenExperiment({
    companyNames: ["Acme"],
    excludeEmail: () => false,
    rows: [row({ anonymous_id: "a1" }), row({ anonymous_id: "b1", arm: "B" })],
  });
  const [a, b] = summary.variants;
  assert.deepEqual(
    a.summaryMetrics?.map((item) => [item.label, item.description]),
    b.summaryMetrics?.map((item) => [item.label, item.description])
  );
  assert.match(metric(summary, 0, "따로: 비슷한")?.description ?? "", /B에만 있어요/);
  assert.match(summary.caveat ?? "", /4·5단계/);
});

test("the query folds a Safari hop into the first browser and reads every per-browser fact once", () => {
  assert.match(JOBS_ONESCREEN_AB_SQL, /metadata->>'fromVisitor'/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /not exists \(select 1 from hops h where h\.alias = v\.anonymous_id\)/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /o\.event_type in \('jobs_login_step', 'job_onescreen_step'\)/);
  assert.match(JOBS_ONESCREEN_AB_SQL, /pending_user_ids/);
  // No per-browser subqueries in the final select (they made the query grow with browsers squared).
  const finalSelect = JOBS_ONESCREEN_AB_SQL.slice(JOBS_ONESCREEN_AB_SQL.lastIndexOf("\nselect b.anonymous_id"));
  assert.doesNotMatch(finalSelect, /exists \(|array\(/);
});
