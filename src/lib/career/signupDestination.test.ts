import assert from "node:assert/strict";
import test from "node:test";
import { signupDestination } from "./signupDestination";

test("unfinished signups never reach the 5-step form: /jobs goes back to its card, the rest to /career/join (12/10)", () => {
  assert.deepEqual(signupDestination({ query: { source: "landing", lid: "l", gtm: "m", next: "apply_on_behalf", other: "x" } }), {
    pathname: "/career/join", query: { source: "landing", lid: "l", gtm: "m", next: "apply_on_behalf" },
  });
  assert.deepEqual(signupDestination({ query: { source: "official_jobs", job_slug: "a b", job: "Engineer", utm_source: "u" } }), {
    pathname: "/jobs/a%20b", query: { onescreen: "1", utm_source: "u" },
  });
  assert.deepEqual(signupDestination({ query: { job_role_id: "r" } }), {
    pathname: "/career/join", query: { job_role_id: "r", source: "official_jobs" },
  });
  assert.deepEqual(signupDestination({ query: {}, signedUpFromJobs: true, signupJobSlug: "first" }), {
    pathname: "/jobs/first", query: { onescreen: "1" },
  });
  assert.deepEqual(signupDestination({ query: {}, signedUpFromJobs: true, signupJobSlug: null }), {
    pathname: "/career/join", query: { source: "official_jobs" },
  });
  // A Harper mail's link stays with the mail, even for someone who once came from /jobs.
  assert.deepEqual(signupDestination({ query: { gtm: "m" }, signedUpFromJobs: true, signupJobSlug: "first" }), {
    pathname: "/career/join", query: { gtm: "m" },
  });
  // A reply choice from a Harper email keeps going, even for someone from /jobs.
  assert.deepEqual(signupDestination({ query: { emailReply: "d", emailReplySig: "s" }, signedUpFromJobs: true, signupJobSlug: "first" }), {
    pathname: "/career/join", query: { emailReply: "d", emailReplySig: "s" },
  });
  assert.deepEqual(signupDestination({ query: { start: "call", email_onboarding: "t", mail: "a@b.c", invite: "i" } }), {
    pathname: "/career/join", query: { start: "call", email_onboarding: "t", mail: "a@b.c", invite: "i" },
  });
  // Someone invited to a room signs up on the way there, wherever they first came from.
  assert.deepEqual(signupDestination({ query: { room: "우리-팀-채용" }, signedUpFromJobs: true, signupJobSlug: "first" }), {
    pathname: "/career/join", query: { room: "우리-팀-채용" },
  });
  assert.deepEqual(signupDestination({ query: { start: ["chat", "call"] } }), { pathname: "/career/join", query: { start: "chat" } });
});
