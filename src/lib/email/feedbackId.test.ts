import assert from "node:assert/strict";
import test from "node:test";
import {
  careerMailKind,
  contactMailKind,
  crmCampaign,
  fallbackMailKind,
  feedbackIdHeaderOn,
  feedbackIdHeaderOnAnyPath,
  feedbackIdHeaders,
  feedbackIdValue,
  mailKindTags,
  mailMarks,
  mailMarkVariants,
  MAIL_KINDS,
} from "./feedbackId";

const ON = { EMAIL_FEEDBACK_ID_HEADER: "on" };
const OFF = {};

test("Feedback-ID: kind, stream and the sender id, with a campaign only when given", () => {
  assert.equal(feedbackIdValue("gtm-followup"), "gtm-followup:gtm:harper");
  assert.equal(feedbackIdValue("career-periodic"), "career-periodic:career:harper");
  assert.equal(feedbackIdValue("crm-broadcast", "crm-3f2a9c01b7de"), "crm-3f2a9c01b7de:crm-broadcast:crm:harper");
  // A campaign that is not a safe value, or that reuses a kind name, is left out (a value names one field only).
  assert.equal(feedbackIdValue("crm-broadcast", "Bad Value:x"), "crm-broadcast:crm:harper");
  assert.equal(feedbackIdValue("crm-broadcast", "gtm-first"), "crm-broadcast:crm:harper");
});

test("every kind and value fits Gmail's header and Resend's tag rules", () => {
  for (const kind of Object.keys(MAIL_KINDS) as Array<keyof typeof MAIL_KINDS>) {
    const value = feedbackIdValue(kind, "crm-abc");
    assert.equal(value.split(":").length, 4);
    assert.match(value, /^[a-z0-9-]+(:[a-z0-9-]+)*$/);
    assert.ok(kind.startsWith(`${MAIL_KINDS[kind].stream}-`), `${kind} starts with its stream`);
    for (const tag of mailKindTags(kind, "crm-abc")) assert.match(tag.value, /^[A-Za-z0-9_-]+$/);
  }
});

test("a CRM campaign is per broadcast, short and safe", () => {
  assert.equal(crmCampaign("3F2A9C01-B7DE-4C11-9E00-1234567890AB"), "crm-3f2a9c01b7de");
  assert.equal(crmCampaign(null), null);
  assert.equal(crmCampaign("---"), null);
});

test("kinds from a career run's contact scope and a contact-queue mail type", () => {
  assert.equal(careerMailKind("career_periodic"), "career-periodic");
  // A periodic run of an older scope (delivery.ts isCareerPeriodicRun) is periodic; other scopes keep their kind.
  assert.equal(careerMailKind("external_recommendations", true), "career-periodic");
  assert.equal(careerMailKind("career_check_in", true), "career-periodic");
  assert.equal(careerMailKind("matching", true), "career-matching");
  assert.equal(careerMailKind("delegated_work", true), "career-delegated");
  assert.equal(careerMailKind("external_recommendations"), "career-recommend");
  assert.equal(careerMailKind("career_check_in"), "career-checkin");
  assert.equal(careerMailKind("matching"), "career-matching");
  assert.equal(careerMailKind("delegated_work"), "career-delegated");
  assert.equal(careerMailKind(undefined), "career-other");
  assert.equal(contactMailKind("crm_broadcast"), "crm-broadcast");
  assert.equal(contactMailKind("onboarding"), "service-onboarding");
  assert.equal(contactMailKind("company_talent_request"), "service-company-request");
  assert.equal(contactMailKind("meeting_schedule_candidate_invitation"), "service-notice");
});

test("an unnamed mail's kind comes from its sender", () => {
  assert.equal(fallbackMailKind("Ashley <ashley@talentharper.com>"), "gtm-other");
  assert.equal(fallbackMailKind("noreply@matchharper.com"), "auth-code");
  assert.equal(fallbackMailKind("Harper <hello@matchharper.com>"), "service-other");
  assert.equal(fallbackMailKind(null), "service-other");
});

test("the header goes only on the paths EMAIL_FEEDBACK_ID_HEADER names", () => {
  assert.equal(feedbackIdHeaderOn("resend", ON), true);
  assert.equal(feedbackIdHeaderOn("gmail", ON), true);
  assert.equal(feedbackIdHeaderOn("resend", { EMAIL_FEEDBACK_ID_HEADER: " ON " }), true);
  assert.equal(feedbackIdHeaderOn("gmail", { EMAIL_FEEDBACK_ID_HEADER: "gmail" }), true);
  assert.equal(feedbackIdHeaderOn("resend", { EMAIL_FEEDBACK_ID_HEADER: "gmail" }), false);
  assert.equal(feedbackIdHeaderOn("resend", { EMAIL_FEEDBACK_ID_HEADER: "gmail, resend" }), true);
  assert.equal(feedbackIdHeaderOn("resend", { EMAIL_FEEDBACK_ID_HEADER: "off" }), false);
  assert.equal(feedbackIdHeaderOn("gmail", OFF), false);
  assert.equal(feedbackIdHeaderOnAnyPath({ EMAIL_FEEDBACK_ID_HEADER: "gmail" }), true);
  assert.equal(feedbackIdHeaderOnAnyPath(OFF), false);
  assert.deepEqual(feedbackIdHeaders("gtm-company", { path: "gmail", env: OFF }), {});
  assert.deepEqual(feedbackIdHeaders("gtm-company", { path: "gmail", env: ON }), { "Feedback-ID": "gtm-company:gtm:harper" });
  assert.deepEqual(feedbackIdHeaders("crm-broadcast", { path: "resend", campaign: "crm-abc", env: { EMAIL_FEEDBACK_ID_HEADER: "resend" } }),
    { "Feedback-ID": "crm-abc:crm-broadcast:crm:harper" });
});

test("marks: an explicit kind always; without one only a send with no idempotency key", () => {
  const explicit = mailMarks({ mailKind: "gtm-first", from: "ashley@matchharper.com", idempotencyKey: "k", env: ON });
  assert.deepEqual(explicit?.headers, { "Feedback-ID": "gtm-first:gtm:harper" });
  assert.deepEqual(explicit?.tags, [{ name: "mail_kind", value: "gtm-first" }, { name: "mail_stream", value: "gtm" }]);
  // Switch off (the default), or on only for the Gmail API path: the tags only.
  const off = mailMarks({ mailKind: "gtm-first", from: "ashley@matchharper.com", idempotencyKey: "k", env: OFF });
  assert.deepEqual(off?.headers, {});
  assert.deepEqual(off?.tags, explicit?.tags);
  const gmailOnly = mailMarks({ mailKind: "gtm-first", from: "ashley@matchharper.com", env: { EMAIL_FEEDBACK_ID_HEADER: "gmail" } });
  assert.deepEqual(gmailOnly?.headers, {});
  // A retried send must repeat its first request: a stored request from before marks existed stays unmarked.
  assert.equal(mailMarks({ from: "hello@matchharper.com", idempotencyKey: "career-agent/1", env: ON }), null);
  assert.deepEqual(mailMarks({ from: "hello@matchharper.com", env: ON })?.headers, { "Feedback-ID": "service-other:service:harper" });
  // An unknown stored value is not trusted as a kind.
  assert.equal(mailMarks({ mailKind: "nope" as never, from: "hello@matchharper.com", idempotencyKey: "k", env: ON }), null);
});

test("a caller's own Feedback-ID header wins; the tags still go", () => {
  const marks = mailMarks({ mailKind: "gtm-reply", from: "a@b.c", headers: { "feedback-id": "x:harper" }, env: ON });
  assert.deepEqual(marks?.headers, {});
  assert.equal(marks?.tags[0].value, "gtm-reply");
});

test("variants: every body an earlier request under the same key may have had, the current one first", () => {
  const tags = mailKindTags("career-unseen");
  const header = { "Feedback-ID": "career-unseen:career:harper" };
  const base = { mailKind: "career-unseen" as const, from: "hello@matchharper.com", idempotencyKey: "k" };
  // Switch off now: sent with the header before it was turned off, or before the marks existed.
  assert.deepEqual(mailMarkVariants({ ...base, env: OFF }), [{ headers: {}, tags }, { headers: header, tags }, null]);
  // Switch on now: sent before it was turned on, or before the marks existed.
  assert.deepEqual(mailMarkVariants({ ...base, env: ON }), [{ headers: header, tags }, { headers: {}, tags }, null]);
  // The caller's own header never changes, so only the marks' arrival can differ.
  assert.deepEqual(mailMarkVariants({ ...base, headers: { "Feedback-ID": "x:harper" }, env: ON }), [{ headers: {}, tags }, null]);
  // No key: nothing earlier to match. An unmarked keyed send: nothing to vary.
  assert.equal(mailMarkVariants({ mailKind: "career-unseen", from: "hello@matchharper.com", env: ON }).length, 1);
  assert.deepEqual(mailMarkVariants({ from: "hello@matchharper.com", idempotencyKey: "k", env: ON }), [null]);
});
