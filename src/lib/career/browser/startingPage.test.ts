import assert from "node:assert/strict";
import test from "node:test";
import { applicationPagesFromRuns, browserApplicationState, otherApplicationPage, startingPageLine } from "./startingPage";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const run = (roles: string[], url: string | null, last = "") => ({ request: { role_refs: roles, url }, result: { url: last } });

test("a browser is new, on this application, or on another one by its latest run that named roles", () => {
  assert.equal(browserApplicationState([], [A]), "new");
  assert.equal(browserApplicationState([run([A], null)], [A]), "same");
  assert.equal(browserApplicationState([run([B], "https://b.example.test/apply"), run([A], null)], [A]), "other");
  // A later run that named no role went on with the same application (a code, an answer).
  assert.equal(browserApplicationState([run([], null), run([A], null)], [A]), "same");
  // Without roles there is nothing to compare: it continues where the browser is, as before.
  assert.equal(browserApplicationState([run([B], null)], []), "same");
  assert.equal(browserApplicationState([run([], null)], [A]), "same");
  assert.equal(otherApplicationPage([run([B], "https://b.example.test/jobs/1", "https://b.example.test/jobs/1/apply")]),
    "https://b.example.test/jobs/1/apply");
});

test("this application's pages come from Harper's latest work on it in other browsers", () => {
  const pages = applicationPagesFromRuns([
    run([B], "https://b.example.test/apply", "https://b.example.test/done"),
    run([A], null, "https://a.example.test/apply/review"),
    run([A], "https://a.example.test/apply", "https://a.example.test/apply/step-2"),
  ], [A]);
  assert.deepEqual(pages, { start: "https://a.example.test/apply", last: "https://a.example.test/apply/review" });
  assert.deepEqual(applicationPagesFromRuns([run([A], "about:blank", "about:blank")], [A]), {});
});

test("a new browser for a submit is told where the application is; one on another application is told to move", () => {
  assert.equal(startingPageLine("new", { start: "https://a.example.test/apply", last: "https://a.example.test/apply/review" }),
    "No starting URL was given, and this browser starts on a blank page. For this application, Harper's earlier work on it started at https://a.example.test/apply and last showed https://a.example.test/apply/review.");
  assert.equal(startingPageLine("new", { posting: "https://jobs.example.test/1" }),
    "No starting URL was given, and this browser starts on a blank page. For this application, its posting is at https://jobs.example.test/1.");
  assert.equal(startingPageLine("new", {}), "");
  assert.equal(startingPageLine("other", { posting: "https://jobs.example.test/1" }, "https://b.example.test/apply"),
    "No starting URL was given. The page this browser has open may be another application it worked on (https://b.example.test/apply): unless it is this application's page, go to this application: its posting is at https://jobs.example.test/1.");
  assert.match(startingPageLine("other", {}), /unless it is this application's page, find this application's own page first\.$/);
});
