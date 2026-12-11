import assert from "node:assert/strict";
import test from "node:test";
import {
  addJobsCardStep,
  addSignupFormLog,
  buildSignupFormView,
  countSignupFormSteps,
  createSignupFormEvidence,
  hasSavedSignupMaterial,
  isNewSignupScreensSignup,
  isSignupProgressPastName,
  NEW_SIGNUP_SCREENS_SINCE,
  type SignupFormEvidence,
} from "./signupFormSteps";

// 12/10 KST is 2026-12-09T15:00Z onwards.
const NEW_SIGNUP = "2026-12-10T02:00:00.000Z";
const OLD_SIGNUP = "2026-12-05T02:00:00.000Z";

const withLogs = (
  evidence: SignupFormEvidence,
  logs: Array<[type: string, at: string]>
) => {
  for (const [type, at] of logs) addSignupFormLog(evidence, type, at);
  return evidence;
};

const between = (start: string, endExclusive: string) => (iso: string) =>
  iso >= start && iso < endExclusive;

test("counts sign-ups from 12/10 KST on the new screens and earlier ones on the old form", () => {
  assert.equal(isNewSignupScreensSignup(NEW_SIGNUP_SCREENS_SINCE), true);
  assert.equal(isNewSignupScreensSignup("2026-12-10T00:00:00+09:00"), true);
  assert.equal(isNewSignupScreensSignup("2026-12-09T15:00:00+00:00"), true);
  assert.equal(isNewSignupScreensSignup("2026-12-09T14:59:59.999Z"), false);
  assert.equal(isNewSignupScreensSignup("2026-12-09T23:59:59+09:00"), false);
  assert.equal(isNewSignupScreensSignup(null), false);
  assert.equal(isNewSignupScreensSignup("not a date"), false);
});

test("reads /career/join's step logs and the old form's, and ignores other logs", () => {
  const evidence = withLogs(createSignupFormEvidence(), [
    ["career_join_name_done", "2026-12-11T01:00:00.000Z"],
    ["career_join_material_done", "2026-12-11T01:02:00.000Z"],
    ["career_click_join_start", "2026-12-11T01:05:00.000Z"],
    ["career_click_onboarding_next_step_1", "2026-12-01T01:00:00.000Z"],
    ["career_click_onboarding_next_step_2", "2026-12-01T01:01:00.000Z"],
    ["career_click_onboarding_next_step_3", "2026-12-01T01:02:00.000Z"],
    ["career_click_onboarding_submit_button", "2026-12-01T01:03:00.000Z"],
    ["career_click_onboarding_submit", "2026-12-01T01:04:00.000Z"],
    ["career_app_opened", "2026-12-01T01:05:00.000Z"],
  ]);

  assert.deepEqual(evidence.nameAt, ["2026-12-11T01:00:00.000Z"]);
  assert.deepEqual(evidence.materialAt, ["2026-12-11T01:02:00.000Z"]);
  assert.deepEqual(evidence.legacyAt, {
    onboarding_basic: ["2026-12-01T01:00:00.000Z"],
    onboarding_role: ["2026-12-01T01:01:00.000Z"],
    onboarding_profile: ["2026-12-01T01:02:00.000Z"],
    onboarding_visibility: ["2026-12-01T01:03:00.000Z", "2026-12-01T01:04:00.000Z"],
  });
});

test("reads the /jobs card's name (typed or Google's) and material steps only", () => {
  const evidence = createSignupFormEvidence();
  addJobsCardStep(evidence, { step: "open", kind: "role" }, "2026-12-11T00:59:00.000Z");
  addJobsCardStep(evidence, { step: "email_verified" }, "2026-12-11T01:00:00.000Z");
  addJobsCardStep(evidence, { step: "name_done", source: "google" }, "2026-12-11T01:01:00.000Z");
  addJobsCardStep(evidence, { step: "material_done", material: "resume" }, "2026-12-11T01:02:00.000Z");
  addJobsCardStep(evidence, null, "2026-12-11T01:03:00.000Z");
  addJobsCardStep(evidence, ["name_done"], "2026-12-11T01:04:00.000Z");

  assert.deepEqual(evidence.nameAt, ["2026-12-11T01:01:00.000Z"]);
  assert.deepEqual(evidence.materialAt, ["2026-12-11T01:02:00.000Z"]);
});

test("reads the progress record past the name and saved materials", () => {
  assert.equal(isSignupProgressPastName({ step: "profile" }), true);
  assert.equal(isSignupProgressPastName({ step: "engagement", engagementTypes: [] }), true);
  assert.equal(isSignupProgressPastName({ step: "profile_manual" }), true);
  assert.equal(isSignupProgressPastName({ step: "basic" }), false);
  assert.equal(isSignupProgressPastName(null), false);
  assert.equal(isSignupProgressPastName("profile"), false);

  assert.equal(hasSavedSignupMaterial({ resume_file_name: "cv.pdf", resume_links: [] }), true);
  assert.equal(
    hasSavedSignupMaterial({ resume_file_name: null, resume_links: ["https://www.linkedin.com/in/someone"] }),
    true
  );
  assert.equal(hasSavedSignupMaterial({ resume_file_name: " ", resume_links: ["", "  "] }), false);
  assert.equal(hasSavedSignupMaterial({ resume_file_name: null, resume_links: null }), false);
});

test("a /career/join sign-up counts at each step it logged", () => {
  const named = withLogs(createSignupFormEvidence({ signupAt: NEW_SIGNUP }), [
    ["career_join_name_done", "2026-12-10T02:01:00.000Z"],
  ]);
  const gaveMaterial = withLogs(createSignupFormEvidence({ signupAt: NEW_SIGNUP }), [
    ["career_join_name_done", "2026-12-10T02:01:00.000Z"],
    ["career_join_material_done", "2026-12-10T02:02:00.000Z"],
  ]);
  const leftAtName = createSignupFormEvidence({ signupAt: NEW_SIGNUP });

  const counts = countSignupFormSteps([named, gaveMaterial, leftAtName]);

  assert.equal(counts.joinSignups, 3);
  assert.equal(counts.legacySignups, 0);
  assert.deepEqual(counts.all, { name: 2, materials: 1 });
  assert.deepEqual(counts.join, { name: 2, materials: 1, completed: 0 });
});

test("a Google sign-up on the card passes 이름 with the Google name, without a name step of its own", () => {
  const google = createSignupFormEvidence({ signupAt: NEW_SIGNUP });
  addJobsCardStep(google, { step: "email_verified" }, "2026-12-10T02:00:30.000Z");
  addJobsCardStep(google, { step: "name_done", source: "google" }, "2026-12-10T02:01:00.000Z");
  const googleWithResume = createSignupFormEvidence({ signupAt: NEW_SIGNUP });
  addJobsCardStep(googleWithResume, { step: "name_done", source: "google" }, "2026-12-10T02:01:00.000Z");
  addJobsCardStep(googleWithResume, { step: "material_done", material: "resume" }, "2026-12-10T02:02:00.000Z");

  const counts = countSignupFormSteps([google, googleWithResume]);

  assert.deepEqual(counts.join, { name: 2, materials: 1, completed: 0 });
});

test("someone who finished counts as having passed every step before it (both groups)", () => {
  const newFinished = createSignupFormEvidence({
    signupAt: NEW_SIGNUP,
    completedAt: "2026-12-10T02:05:00.000Z",
  });
  const oldFinished = createSignupFormEvidence({
    signupAt: OLD_SIGNUP,
    completedAt: "2026-12-05T02:05:00.000Z",
  });
  const oldStoppedAtRole = withLogs(createSignupFormEvidence({ signupAt: OLD_SIGNUP }), [
    ["career_click_onboarding_next_step_1", "2026-12-05T02:01:00.000Z"],
  ]);

  const counts = countSignupFormSteps([newFinished, oldFinished, oldStoppedAtRole]);

  assert.deepEqual(counts.join, { name: 1, materials: 1, completed: 1 });
  assert.deepEqual(counts.legacy, {
    onboarding_basic: 2,
    onboarding_role: 1,
    onboarding_profile: 1,
    onboarding_visibility: 1,
    completed: 1,
  });
  assert.equal(counts.joinSignups, 1);
  assert.equal(counts.legacySignups, 2);
});

test("12/10 sign-ups without step logs count from the progress record and saved materials", () => {
  // /career/join after 20:36 (the progress record is past the name) who left at 자료.
  const leftAtMaterials = createSignupFormEvidence({ signupAt: NEW_SIGNUP, progressPastName: true });
  // Submitted a résumé that could not be read: it is saved before it is read.
  const resumeSaved = createSignupFormEvidence({ signupAt: NEW_SIGNUP, savedMaterial: true });
  // /career/join between 04:00 and 20:36 with no progress record: not counted.
  const unknown = createSignupFormEvidence({ signupAt: NEW_SIGNUP });
  // An earlier sign-up's progress record and résumé came from the old form: not the new steps.
  const oldWithRecords = createSignupFormEvidence({
    signupAt: OLD_SIGNUP,
    progressPastName: true,
    savedMaterial: true,
  });

  const counts = countSignupFormSteps([leftAtMaterials, resumeSaved, unknown, oldWithRecords]);

  assert.deepEqual(counts.join, { name: 2, materials: 1, completed: 0 });
  assert.deepEqual(counts.all, { name: 2, materials: 1 });
  assert.equal(counts.legacy.onboarding_basic, 0);
});

test("a period counts the steps done in it, and saved state for sign-ups in it", () => {
  const period = between("2026-12-10T15:00:00.000Z", "2026-12-11T15:00:00.000Z"); // 12/11 KST
  const signedUpBefore = withLogs(createSignupFormEvidence({ signupAt: NEW_SIGNUP }), [
    ["career_join_name_done", "2026-12-10T02:01:00.000Z"],
    ["career_join_material_done", "2026-12-11T01:00:00.000Z"],
  ]);
  const savedButSignedUpBefore = createSignupFormEvidence({
    signupAt: NEW_SIGNUP,
    progressPastName: true,
    savedMaterial: true,
  });
  const finishedInPeriod = createSignupFormEvidence({
    signupAt: NEW_SIGNUP,
    completedAt: "2026-12-11T03:00:00.000Z",
  });
  const finishedBefore = createSignupFormEvidence({
    signupAt: NEW_SIGNUP,
    completedAt: "2026-12-10T03:00:00.000Z",
  });
  const signedUpInPeriod = createSignupFormEvidence({
    signupAt: "2026-12-11T02:00:00.000Z",
    progressPastName: true,
  });

  const counts = countSignupFormSteps(
    [signedUpBefore, savedButSignedUpBefore, finishedInPeriod, finishedBefore, signedUpInPeriod],
    period
  );

  assert.equal(counts.joinSignups, 1);
  assert.deepEqual(counts.join, { name: 2, materials: 2, completed: 1 });
});

test("with no sign-up before 12/10 in the selection, 이름 and 이력서·LinkedIn are funnel rows", () => {
  const view = buildSignupFormView(
    countSignupFormSteps([
      withLogs(createSignupFormEvidence({ signupAt: NEW_SIGNUP }), [
        ["career_join_name_done", "2026-12-10T02:01:00.000Z"],
      ]),
      createSignupFormEvidence({ signupAt: NEW_SIGNUP, completedAt: "2026-12-10T02:09:00.000Z" }),
      // Signed up before, finished on the new screens: in the funnel's Onboarding complete, so in its steps too.
      createSignupFormEvidence({ signupAt: OLD_SIGNUP, completedAt: "2026-12-11T02:09:00.000Z" }),
    ], between("2026-12-09T15:00:00.000Z", "2026-12-12T15:00:00.000Z"))
  );

  assert.deepEqual(view.separate, []);
  assert.deepEqual(
    view.funnelSteps.map((step) => [step.key, step.label, step.count]),
    [
      ["onboarding_name", "이름", 3],
      ["onboarding_materials", "이력서·LinkedIn", 2],
    ]
  );
  assert.ok(view.funnelSteps.every((step) => step.tooltip.length > 0 && step.detail.length > 0));
});

test("with sign-ups from both sides of 12/10, each group is listed apart on its own sign-ups", () => {
  const people = [
    withLogs(createSignupFormEvidence({ signupAt: NEW_SIGNUP }), [
      ["career_join_name_done", "2026-12-10T02:01:00.000Z"],
      ["career_join_material_done", "2026-12-10T02:02:00.000Z"],
    ]),
    withLogs(createSignupFormEvidence({ signupAt: NEW_SIGNUP }), [
      ["career_join_name_done", "2026-12-10T02:01:00.000Z"],
    ]),
    createSignupFormEvidence({ signupAt: NEW_SIGNUP, completedAt: "2026-12-10T02:09:00.000Z" }),
    createSignupFormEvidence({ signupAt: NEW_SIGNUP }),
    withLogs(createSignupFormEvidence({ signupAt: OLD_SIGNUP }), [
      ["career_click_onboarding_next_step_1", "2026-12-05T02:01:00.000Z"],
      ["career_click_onboarding_next_step_2", "2026-12-05T02:02:00.000Z"],
    ]),
    createSignupFormEvidence({ signupAt: OLD_SIGNUP }),
  ];

  const view = buildSignupFormView(countSignupFormSteps(people));

  assert.deepEqual(view.funnelSteps, []);
  assert.deepEqual(
    view.separate.map((form) => [form.key, form.label, form.signupCount]),
    [
      ["join", "12/10부터 새 가입 화면", 4],
      ["legacy", "12/10 전 옛 가입 양식", 2],
    ]
  );
  const [join, legacy] = view.separate;
  assert.deepEqual(
    join.steps.map((step) => [step.key, step.count, step.rateFromSignup, step.rateFromPrevious]),
    [
      ["onboarding_name", 3, 0.75, 0.75],
      ["onboarding_materials", 2, 0.5, 2 / 3],
      ["onboarding_completed", 1, 0.25, 0.5],
    ]
  );
  assert.deepEqual(
    legacy.steps.map((step) => [step.key, step.label, step.count, step.rateFromSignup]),
    [
      ["onboarding_basic", "기본 정보 통과", 1, 0.5],
      ["onboarding_role", "찾는 역할 통과", 1, 0.5],
      ["onboarding_profile", "3단계 통과", 0, 0],
      ["onboarding_visibility", "마지막 단계 제출", 0, 0],
      ["onboarding_completed", "Onboarding complete", 0, 0],
    ]
  );
  assert.equal(legacy.steps[3].rateFromPrevious, null);
  assert.match(join.detail, /가입 4명 기준/);
  assert.match(legacy.detail, /가입 2명 기준/);
});

test("a selection with only sign-ups before 12/10 lists the old form alone", () => {
  const view = buildSignupFormView(
    countSignupFormSteps([
      withLogs(createSignupFormEvidence({ signupAt: OLD_SIGNUP }), [
        ["career_click_onboarding_next_step_1", "2026-12-05T02:01:00.000Z"],
      ]),
    ])
  );

  assert.deepEqual(view.funnelSteps, []);
  assert.deepEqual(view.separate.map((form) => form.key), ["legacy"]);
});
