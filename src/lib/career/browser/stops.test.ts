import assert from "node:assert/strict";
import test from "node:test";
import { browserRunStop, signInOnJobPlatform, withSignInHandover } from "./stops";

const ROLE = "11111111-1111-4111-8111-111111111111";
const run = (request: Record<string, unknown> = { role_refs: [ROLE], mode: "prepare" }, status = "completed") => ({ status, request });
const atSignIn = (stoppedAt: string, url = "https://acme.wd1.myworkdayjobs.com/careers/login") => ({
  summary: "The account choice page is open.", evidence: [], needsUser: false, url, submitted: "no", verificationCode: "none", stoppedAt,
});

test("reads the stop as given, case-insensitively, and nothing else", () => {
  assert.equal(browserRunStop({ stoppedAt: " Sign_In " }), "sign_in");
  assert.equal(browserRunStop({ stoppedAt: "sign_in_as_asked" }), "sign_in_as_asked");
  assert.equal(browserRunStop({ stoppedAt: "posting_closed" }), "posting_closed");
  assert.equal(browserRunStop({ stoppedAt: "none" }), null);
  assert.equal(browserRunStop({}), null);
  assert.equal(browserRunStop({ stoppedAt: 3 }), null);
});

test("an application's run that ends at a sign-in or account page goes to the person", () => {
  const result = atSignIn("sign_in");
  assert.deepEqual(withSignInHandover(run(), result), { ...result, needsUser: true, handedOver: "sign_in" });
  // A submission that landed on a sign-in (an expired login) goes the same way.
  assert.equal(withSignInHandover(run({ role_refs: [ROLE], mode: "execute" }), result).needsUser, true);
  // So does a look that stopped at the company's own sign-in: applying goes through it.
  assert.equal(withSignInHandover(run(), atSignIn("sign_in_as_asked")).needsUser, true);
  // And a job platform's sign-in on a run that needed to get past it (applying there).
  assert.equal(withSignInHandover(run(), atSignIn("sign_in", "https://id.wanted.co.kr/login")).needsUser, true);
});

test("a look that stopped at a job platform's sign-in keeps the browser: the company's own posting comes first", () => {
  for (const url of ["https://id.wanted.co.kr/login", "https://career.rememberapp.co.kr/signup", "https://www.linkedin.com/signup", "https://kr.linkedin.com/login"]) {
    const result = atSignIn("sign_in_as_asked", url);
    assert.equal(withSignInHandover(run(), result), result, url);
  }
  // A sign-in provider's page counts as the site the run started on.
  const kakao = atSignIn("sign_in_as_asked", "https://accounts.kakao.com/login");
  assert.equal(withSignInHandover(run({ role_refs: [ROLE], mode: "prepare", url: "https://groupby.kr/positions/1" }), kakao), kakao);
  assert.equal(withSignInHandover(run({ role_refs: [ROLE], mode: "prepare", url: "https://jobs.acme.test/apply" }), kakao).needsUser, true);
});

test("job platform hosts", () => {
  assert.equal(signInOnJobPlatform({}, { url: "https://www.saramin.co.kr/zf_user/auth" }), true);
  assert.equal(signInOnJobPlatform({}, { url: "https://jumpit.saramin.co.kr/login" }), true);
  assert.equal(signInOnJobPlatform({}, { url: "https://id.jobstreet.com/login" }), true);
  assert.equal(signInOnJobPlatform({}, { url: "https://jobs.ashbyhq.com/acme/application" }), false);
  assert.equal(signInOnJobPlatform({}, { url: "https://notlinkedin.com/login" }), false);
  assert.equal(signInOnJobPlatform({ url: "https://www.wanted.co.kr/wd/1" }, { url: "" }), true);
  assert.equal(signInOnJobPlatform({}, {}), false);
});

test("a run the agent already handed over keeps its own answer", () => {
  const handed = { ...atSignIn("sign_in"), needsUser: true };
  assert.equal(withSignInHandover(run(), handed), handed);
});

test("other runs keep the agent's answer", () => {
  const result = atSignIn("sign_in");
  // Not an application's run: a page read for something else.
  assert.equal(withSignInHandover(run({ mode: "prepare" }), result), result);
  assert.equal(withSignInHandover(run({ role_refs: [], mode: "prepare" }), result), result);
  // A run that did not complete (stopped by the person, failed).
  assert.equal(withSignInHandover(run(undefined, "cancelled"), result), result);
  assert.equal(withSignInHandover(run(undefined, "failed"), result), result);
  // It submitted, or may have.
  for (const submitted of ["yes", "unclear"]) {
    const sent = { ...result, submitted };
    assert.equal(withSignInHandover(run(), sent), sent);
  }
  // A verification screen is Harper's to finish with the code or link, not the person's to operate.
  const code = { ...result, verificationCode: "email" };
  assert.equal(withSignInHandover(run(), code), code);
  // Another stop.
  for (const stoppedAt of ["posting_closed", "none", undefined]) {
    const other = { ...result, stoppedAt };
    assert.equal(withSignInHandover(run(), other), other);
  }
});
