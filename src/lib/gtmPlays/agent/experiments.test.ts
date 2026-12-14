import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_EXPERIMENTS, FIRST_MAIL_COPY_TEST, POSTING_FORM_TEST, SEND_TIME_TEST, armAt, experimentRunning, experimentSpan, hashedArm,
  postingMailArms, postingMailTested, stableUnit,
} from "./experiments";

const kst = (day: string, time: string) => new Date(new Date(`${day}T${time}:00Z`).getTime() - 9 * 3_600_000);
const ids = Array.from({ length: 4_000 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);

test("the tests run on their Korea-time days, and their arms add up", () => {
  for (const item of AGENT_EXPERIMENTS) {
    assert.ok(Math.abs(item.arms.reduce((sum, arm) => sum + arm.share, 0) - 1) < 1e-9, item.key);
    assert.ok(item.arms.some((arm) => arm.arm === item.fallback), item.key);
    assert.ok(Date.parse(item.reportOn) >= experimentSpan(item).end.getTime(), item.key);
  }
  assert.equal(experimentRunning(FIRST_MAIL_COPY_TEST, kst("2026-12-09", "23:59")), false);
  assert.equal(experimentRunning(FIRST_MAIL_COPY_TEST, kst("2026-12-10", "00:00")), true);
  // Ended early (12/14): 12/10-12/12 only, so every mail after the restart takes A.
  assert.equal(experimentRunning(FIRST_MAIL_COPY_TEST, kst("2026-12-12", "23:59")), true);
  assert.equal(experimentRunning(FIRST_MAIL_COPY_TEST, kst("2026-12-13", "00:00")), false);
  assert.equal(experimentRunning(FIRST_MAIL_COPY_TEST, kst("2026-12-22", "10:00")), false);
  // The posting form test starts after the copy test is over, so the two never mix.
  assert.ok(experimentSpan(POSTING_FORM_TEST).start.getTime() >= experimentSpan(FIRST_MAIL_COPY_TEST).end.getTime());
});

test("a person's arm is a fixed hash: the same on every call, near the shares, and the tests do not line up", () => {
  assert.equal(stableUnit("x"), stableUnit("x"));
  assert.ok(stableUnit("x") >= 0 && stableUnit("x") < 1);
  const copyB = ids.filter((id) => hashedArm(FIRST_MAIL_COPY_TEST, id) === "b").length / ids.length;
  const primary = ids.filter((id) => hashedArm(SEND_TIME_TEST, id) === "primary").length / ids.length;
  assert.ok(Math.abs(copyB - 0.5) < 0.03, String(copyB));
  assert.ok(Math.abs(primary - 0.8) < 0.03, String(primary));
  const both = ids.filter((id) => hashedArm(FIRST_MAIL_COPY_TEST, id) === "b" && hashedArm(POSTING_FORM_TEST, id) === "b").length / ids.length;
  assert.ok(Math.abs(both - 0.25) < 0.03, String(both));
});

test("outside its days a test gives its fallback arm, and nothing to keep", () => {
  const id = ids.find((item) => hashedArm(FIRST_MAIL_COPY_TEST, item) === "b")!;
  assert.deepEqual(armAt(FIRST_MAIL_COPY_TEST, id, kst("2026-12-11", "10:00")), { arm: "b", assigned: true });
  assert.deepEqual(armAt(FIRST_MAIL_COPY_TEST, id, kst("2026-12-09", "10:00")), { arm: "a", assigned: false });
  assert.deepEqual(armAt(FIRST_MAIL_COPY_TEST, id, kst("2026-12-30", "10:00")), { arm: "a", assigned: false });
});

test("only an external posting's first mail is in the copy and form tests", () => {
  const person = { id: ids.find((item) => hashedArm(FIRST_MAIL_COPY_TEST, item) === "b")!, method: "signal_post" as const, messageKind: null, searchGroup: null };
  assert.equal(postingMailTested(person), true);
  assert.equal(postingMailTested({ ...person, method: "request" }), false);
  assert.equal(postingMailTested({ ...person, messageKind: "general" }), false);
  assert.equal(postingMailTested({ ...person, messageKind: "coaching" }), false);
  assert.equal(postingMailTested({ ...person, searchGroup: "customer_role" }), false);
  const during = postingMailArms(person, kst("2026-12-11", "10:00"));
  assert.equal(during.copy, "b");
  assert.deepEqual(during.kept, { [FIRST_MAIL_COPY_TEST.key]: "b" });
  assert.deepEqual(postingMailArms({ ...person, searchGroup: "customer_role" }, kst("2026-12-11", "10:00")), { copy: "a", form: "a", kept: {} });
  // After the copy test: A. The posting list test was cancelled (12/14): A too, and nothing kept.
  const later = postingMailArms(person, kst("2026-12-26", "10:00"));
  assert.deepEqual(later, { copy: "a", form: "a", kept: {} });
  assert.equal(AGENT_EXPERIMENTS.some((item) => item.key === POSTING_FORM_TEST.key), false);
});
