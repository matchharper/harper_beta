import assert from "node:assert/strict";
import test from "node:test";
import {
  REVIEW_SCHEMA, REVIEW_SYSTEM_PROMPT, cleanReviewReason, parseGrade, parseReviews, reviewPostingText, reviewUserPrompt,
  verdictAgrees, withReviews, withVerdict,
} from "./review";
import type { AgentPosting } from "./types";

const AT = "2026-11-17T05:00:00.000Z";

const posting = (roleId: string | null, title: string, patch: Partial<AgentPosting> = {}): AgentPosting => ({
  kind: "external", roleId, url: null, companyName: "Alpha", title, location: "Seoul", why: "결제 경험이 맞아요", ...patch,
});

test("a grade is one of the three codes, or its Korean label; anything else is no grade", () => {
  assert.equal(parseGrade("good"), "good");
  assert.equal(parseGrade(" Unsure "), "unsure");
  assert.equal(parseGrade("poor"), "poor");
  assert.equal(parseGrade("잘 맞음"), "good");
  assert.equal(parseGrade("애매"), "unsure");
  assert.equal(parseGrade("안맞음"), "poor");
  assert.equal(parseGrade("great"), null);
  assert.equal(parseGrade(""), null);
  assert.equal(parseGrade(3), null);
  assert.equal(parseGrade(null), null);
  assert.deepEqual(REVIEW_SCHEMA.properties.reviews.items.properties.grade.enum, ["good", "unsure", "poor"]);
});

test("the grader's answer: one per posting in order, known indexes only, the first answer wins, bad grades dropped", () => {
  const reviews = parseReviews({
    reviews: [
      { index: 1, grade: "poor", reason: "7년 이상을 요구하는데\n경력이 2년이에요." },
      { index: 0, grade: "good", reason: "백엔드 5년 경력과 **시니어 백엔드** 자리가 맞아요 https://example.com/job" },
      { index: 1, grade: "good", reason: "second answer for the same posting" },
      { index: 2, grade: "maybe", reason: "not a grade" },
      { index: 7, grade: "good", reason: "no such posting" },
      { index: "x", grade: "good" },
    ],
  }, 3, AT);
  assert.deepEqual(reviews, [
    { grade: "good", reason: "백엔드 5년 경력과 시니어 백엔드 자리가 맞아요", at: AT },
    { grade: "poor", reason: "7년 이상을 요구하는데 경력이 2년이에요.", at: AT },
    null,
  ]);
  // Not the expected shape (or a failed call): no grades at all.
  assert.deepEqual(parseReviews({ invalidJson: "…" }, 2, AT), [null, null]);
  assert.deepEqual(parseReviews(null, 2, AT), [null, null]);
  // A grade without a reason still counts.
  assert.deepEqual(parseReviews({ reviews: [{ index: 0, grade: "unsure" }] }, 1, AT), [{ grade: "unsure", reason: "", at: AT }]);
  assert.equal(cleanReviewReason("x".repeat(300)).length, 160);
});

test("grades go on their postings; a posting the grader left out stays as it was", () => {
  const postings = [posting("r1", "Backend"), posting("r2", "Data")];
  const graded = withReviews(postings, [null, { grade: "poor", reason: "직무가 달라요", at: AT }]);
  assert.equal("review" in graded[0], false);
  assert.deepEqual(graded[1].review, { grade: "poor", reason: "직무가 달라요", at: AT });
  assert.equal(postings[1].review, undefined);
});

test("the grader reads the person and each posting's own text, never the matcher's note or score", () => {
  const prompt = reviewUserPrompt("Headline: Backend Engineer", [
    { companyName: "Alpha", title: "Senior Backend Engineer", location: "Seoul", text: "Work mode: onsite\nKotlin 7+ years" },
    { companyName: "Beta", title: "Data Engineer", location: null, text: null },
  ]);
  assert.match(prompt, /^PERSON\nHeadline: Backend Engineer/);
  assert.match(prompt, /#0 Senior Backend Engineer · Alpha \(Seoul\)\nWork mode: onsite\nKotlin 7\+ years/);
  assert.match(prompt, /#1 Data Engineer · Beta\n\(no posting text: judge from the title and location\)/);
  assert.doesNotMatch(prompt, /결제 경험이 맞아요|score/i);
  // The rubric names its five points and is stricter than the picker's (between good and unsure: unsure).
  for (const point of ["Role family", "Level", "Must-haves", "Location and remote", "Domain", "choose unsure"]) {
    assert.ok(REVIEW_SYSTEM_PROMPT.includes(point), point);
  }
});

test("a posting's text for the grader: how and at what level it is worked, then its description", () => {
  assert.equal(
    reviewPostingText({ work_mode: "remote", seniority_level: "senior", type: ["full_time"], description: "  Hidden Co builds ledgers.  " }),
    "Work mode (set when collected, may be wrong): remote · Seniority: senior · Employment: full_time\nHidden Co builds ledgers.",
  );
  // The location and the posting's own words come first; the collected work mode is only a hint (Shaun 11/18).
  assert.ok(REVIEW_SYSTEM_PROMPT.includes("come before the Work mode line"));
  assert.equal(reviewPostingText({ description: "Only text" }), "Only text");
  assert.equal(reviewPostingText({ seniority_level: "senior" }), "Seniority: senior");
  assert.equal(reviewPostingText({ seniority_level: " ", description: "" }), null);
  // The whole posting as plain text (11/18: where it is worked from and the years it asks for sit past the first 3,000
  // raw characters in most postings), at most 12,000 characters.
  assert.equal(reviewPostingText({ description: "x".repeat(20_000) })?.length, 12_000);
  assert.equal(
    reviewPostingText({ description: "<div><p>Build &amp; ship</p><ul><li>Must be based in <b>Berlin</b></li></ul></div>" }),
    "Build & ship\n Must be based in Berlin",
  );
  const late = `<p>${"About us. ".repeat(400)}</p><p>Location: San Francisco, on site 5 days a week</p>`;
  assert.ok(reviewPostingText({ description: late })?.includes("San Francisco, on site 5 days a week"));
});

test("Ops's verdict lands on the posting it was clicked on, and only while that posting is still there", () => {
  const postings = [posting("r1", "Backend"), posting(null, "Known by URL"), posting("r3", "Data")];
  const verdict = { value: "wrong" as const, by: "user-1", at: AT };
  const marked = withVerdict(postings, { index: 1, roleId: null, title: "Known by URL" }, verdict);
  assert.deepEqual(marked?.map((item) => item.verdict ?? null), [null, verdict, null]);
  // Changed: 맞음 now.
  const changed = withVerdict(marked!, { index: 1, roleId: null, title: "Known by URL" }, { ...verdict, value: "right" });
  assert.equal(changed?.[1].verdict?.value, "right");
  // Cleared: no verdict key at all.
  const cleared = withVerdict(changed!, { index: 1, roleId: null, title: "Known by URL" }, null);
  assert.equal(cleared && "verdict" in cleared[1], false);
  // The list changed under the screen (a closed posting dropped, another title there): nothing changes.
  assert.equal(withVerdict(postings, { index: 2, roleId: "r2", title: "Data" }, verdict), null);
  assert.equal(withVerdict(postings, { index: 0, roleId: "r1", title: "Frontend" }, verdict), null);
  assert.equal(withVerdict(postings, { index: 5, roleId: "r1", title: "Backend" }, verdict), null);
});

test("Ops and the grader agree when 맞음 meets 잘 맞음 and 안 맞음 meets 안 맞음; 애매 is not compared", () => {
  const review = (grade: "good" | "unsure" | "poor") => ({ grade, reason: "", at: AT });
  const verdict = (value: "right" | "wrong") => ({ value, by: "user-1", at: AT });
  assert.equal(verdictAgrees({ review: review("good"), verdict: verdict("right") }), true);
  assert.equal(verdictAgrees({ review: review("poor"), verdict: verdict("wrong") }), true);
  assert.equal(verdictAgrees({ review: review("good"), verdict: verdict("wrong") }), false);
  assert.equal(verdictAgrees({ review: review("poor"), verdict: verdict("right") }), false);
  assert.equal(verdictAgrees({ review: review("unsure"), verdict: verdict("right") }), null);
  assert.equal(verdictAgrees({ review: null, verdict: verdict("right") }), null);
  assert.equal(verdictAgrees({ review: review("good") }), null);
});

test("the mail carries only postings the grader calls 잘 맞음; 애매, 안 맞음 and ungraded are left out", async () => {
  const { postingsToMail } = await import("./review");
  const base = { kind: "external" as const, roleId: null, url: null, location: null, why: "맞아요." };
  const at = "2026-11-18T00:00:00Z";
  const postings = [
    { ...base, companyName: "예시A", title: "백엔드", review: { grade: "good" as const, reason: "맞아요", at } },
    { ...base, companyName: "예시B", title: "백엔드", review: { grade: "poor" as const, reason: "레벨이 달라요", at } },
    { ...base, companyName: "예시C", title: "백엔드", review: { grade: "unsure" as const, reason: "애매해요", at } },
    { ...base, companyName: "예시D", title: "백엔드" },
  ];
  const { kept, dropped, spare } = postingsToMail(postings, 3);
  assert.deepEqual(kept.map((posting) => posting.companyName), ["예시A"]);
  assert.deepEqual(dropped.map((posting) => posting.companyName), ["예시B", "예시C", "예시D"]);
  assert.deepEqual(spare, []);
  // The pick hands over up to 6: the mail keeps the first `max` 잘 맞음 in the pick's order, the rest are spare.
  const good = (name: string) => ({ ...base, companyName: name, title: "백엔드", review: { grade: "good" as const, reason: "맞아요", at } });
  const six = postingsToMail([good("1"), postings[1], good("2"), good("3"), postings[2], good("4")], 3);
  assert.deepEqual(six.kept.map((posting) => posting.companyName), ["1", "2", "3"]);
  assert.deepEqual(six.spare.map((posting) => posting.companyName), ["4"]);
  assert.deepEqual(six.dropped.map((posting) => posting.companyName), ["예시B", "예시C"]);
});

test("12/2: with no 잘 맞음, a searched person's mail carries the 애매 resting on unknown facts, never a partial fit or 안 맞음", async () => {
  const { MAIL_FACTS_UNSURE, parseDoubt, postingsToMail } = await import("./review");
  assert.equal(MAIL_FACTS_UNSURE, true);
  const base = { kind: "external" as const, roleId: null, url: null, location: null, why: "맞아요." };
  const at = "2026-12-02T00:00:00Z";
  const unsure = (name: string, doubt?: "facts" | "fit") => ({ ...base, companyName: name, title: "데이터 엔지니어", review: { grade: "unsure" as const, reason: "근무지가 맞는지 몰라요", at, ...(doubt ? { doubt } : {}) } });
  const poor = { ...base, companyName: "P", title: "데이터 엔지니어", review: { grade: "poor" as const, reason: "레벨이 달라요", at } };
  const good = { ...base, companyName: "G", title: "데이터 엔지니어", review: { grade: "good" as const, reason: "맞아요", at } };
  const pool = [unsure("F1", "facts"), poor, unsure("FIT", "fit"), unsure("F2", "facts"), unsure("OLD"), unsure("F3", "facts"), unsure("F4", "facts")];
  const lenient = postingsToMail(pool, 3, { factsUnsure: true });
  assert.deepEqual(lenient.kept.map((posting) => posting.companyName), ["F1", "F2", "F3"]);
  assert.equal(lenient.unsureOnly, true);
  assert.deepEqual(lenient.spare.map((posting) => posting.companyName), ["F4"]);
  assert.ok(!lenient.kept.some((posting) => ["P", "FIT", "OLD"].includes(posting.companyName)));
  // Off (the default, the customer Roles, applicants, the DB, follow-ups): as before, nothing.
  const strict = postingsToMail(pool, 3);
  assert.deepEqual(strict.kept, []);
  assert.equal(strict.unsureOnly, false);
  // A mail with a 잘 맞음 stays as it was (no 애매 added).
  const withGood = postingsToMail([unsure("F1", "facts"), good], 3, { factsUnsure: true });
  assert.deepEqual(withGood.kept.map((posting) => posting.companyName), ["G"]);
  assert.equal(withGood.unsureOnly, false);
  // The grader's doubt, read from its answer: only on 애매.
  assert.equal(parseDoubt("facts"), "facts");
  assert.equal(parseDoubt(" FIT "), "fit");
  assert.equal(parseDoubt("none"), null);
  const reviews = parseReviews({ reviews: [
    { index: 0, grade: "unsure", doubt: "facts", reason: "거주지를 몰라요" },
    { index: 1, grade: "good", doubt: "facts", reason: "맞아요" },
    { index: 2, grade: "unsure", doubt: "none", reason: "애매해요" },
  ] }, 3, AT);
  assert.equal(reviews[0]?.doubt, "facts");
  assert.equal(reviews[1]?.doubt, undefined);
  assert.equal(reviews[2]?.doubt, undefined);
  // The schema asks for it, and the prompt says what each means.
  const item = REVIEW_SCHEMA.properties.reviews.items;
  assert.ok((item.required as readonly string[]).includes("doubt"));
  assert.match(REVIEW_SYSTEM_PROMPT, /doubt \(what an unsure rests on\): facts when the only doubt is something the person's facts do not say/);
});
