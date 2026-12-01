import assert from "node:assert/strict";
import test from "node:test";
import { emailLookupEffort, emailLookupEstimateUsd, lookupRunCostUsd } from "./emailLookup";
import {
  LINKEDIN_PROFILE_TEXT_CHARS, linkedinProfileAddress, linkedinProfileCostUsd, linkedinProfileNote, linkedinProfileText,
} from "./linkedinProfile";
import type { ProfileReadPerson } from "./profileRead";

const person: ProfileReadPerson = {
  method: "signal_post", name: "Jane Doe", headline: "Backend Engineer", location: "Seoul", currentCompany: "Example Pay",
  profileUrl: "https://www.linkedin.com/in/jane-doe-000", contactUrl: null, signalUrl: "https://www.linkedin.com/posts/jane-doe-000_activity-1",
  signalText: "Open to work", profileText: null, email: null, emailSource: null,
};
const profileUrl = "https://www.linkedin.com/in/jane-doe-000";

test("treg's profile answer as text: every string of the output in order, treg's metadata left out, cut", () => {
  const body = {
    output: { full_name: "Jane Doe", headline: "Backend Engineer", about: "I build payment backends.\nMail me: jane.writes@gmail.com", experience: [{ title: "Engineer", company: "Example Pay" }] },
    _treg: { served_by: "crawl4ai.linkedin.user.profile", charged_micro: 900 },
  };
  const text = linkedinProfileText(body);
  assert.equal(text, "Jane Doe\nBackend Engineer\nI build payment backends. Mail me: jane.writes@gmail.com\nEngineer\nExample Pay");
  assert.doesNotMatch(text, /crawl4ai/);
  assert.equal(linkedinProfileText(null), "");
  assert.ok(linkedinProfileText({ output: { about: "x".repeat(LINKEDIN_PROFILE_TEXT_CHARS * 2) } }).length <= LINKEDIN_PROFILE_TEXT_CHARS);
});

test("an address on their own LinkedIn profile is used only when it is theirs and one the agent may mail", () => {
  const own = "Jane Doe\nBackend Engineer\nAbout: I build payment backends. Mail me: jane.writes@gmail.com";
  assert.equal(linkedinProfileAddress(person, profileUrl, own), "jane.writes@gmail.com");
  // A company address, or someone else's next to their name only: not used.
  assert.equal(linkedinProfileAddress(person, profileUrl, "Jane Doe\nAbout: our team at Example Pay: jane@examplepay.com"), null);
  const recruiter = `Jane Doe\n${"Lorem ipsum dolor sit amet. ".repeat(20)}\nRecruiting help? Ask John Roe: roe.j@gmail.com`;
  assert.equal(linkedinProfileAddress(person, profileUrl, recruiter), null);
  assert.equal(linkedinProfileAddress(person, profileUrl, "Jane Doe\nNo address here"), null);
});

test("what a read cost, and its timeline line", () => {
  assert.equal(linkedinProfileCostUsd({}, "900"), 0.0009);
  assert.equal(linkedinProfileCostUsd({ _treg: { charged_micro: 1_200 } }, null), 0.0012);
  assert.equal(linkedinProfileCostUsd(null, null), 0);
  assert.match(linkedinProfileNote({ email: "jane.writes@gmail.com", costUsd: 0.0009, httpStatus: null }), /본인이 적은 주소를 찾았어요 · \$0\.0009/);
  assert.match(linkedinProfileNote({ email: null, costUsd: 0, httpStatus: 404 }), /읽지 못했어요 \(404\)/);
  assert.match(linkedinProfileNote({ email: null, costUsd: 0.0009, httpStatus: null }), /쓸 수 있는 주소가 없어요/);
});

test("12/1: half the people get a low-effort Exa run, by their id, at its own price", () => {
  const ids = Array.from({ length: 32 }, (_, index) => `00000000-0000-4000-8000-0000000000${index.toString(16).padStart(2, "0")}`);
  const efforts = ids.map(emailLookupEffort);
  assert.equal(efforts.filter((effort) => effort === "low").length, 16);
  assert.equal(emailLookupEffort(ids[3]), emailLookupEffort(ids[3]));
  assert.ok(Math.abs(emailLookupEstimateUsd("low") - 0.045) < 1e-9);
  assert.ok(Math.abs(emailLookupEstimateUsd("medium") - 0.12) < 1e-9);
  // Without a reported cost, the effort's price list: the run, plus an email it returned.
  assert.equal(lookupRunCostUsd({ output: { structured: {} } }, "low"), 0.025);
  assert.equal(lookupRunCostUsd({ costDollars: { total: 0.031 } }, "low"), 0.031);
  assert.equal(lookupRunCostUsd({ output: { structured: {} } }), 0.1);
});
