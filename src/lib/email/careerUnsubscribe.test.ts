import assert from "node:assert/strict";
import test from "node:test";

import { buildHarperEmailFooterHtml, harperEmailFooterText, HARPER_EMAIL_FOOTER_TEXT } from "./harperFooter";
import { signCareerEmailUnsubscribe, signCrmBroadcastUnsubscribe, verifyCareerEmailUnsubscribe } from "./security";

// The secret is read when a link is signed, so setting it here is enough.
process.env.EMAIL_REPLY_TOKEN_SECRET ||= "test-secret";

const TALENT = "0b6f3c1e-5d0a-4c55-9b8e-2f1d3a4b5c6d";
const OTHER = "1c7a4d2f-6e1b-4d66-8c9f-3a2e4b5c6d7e";

test("a career unsubscribe link verifies only for its own person", () => {
  const token = signCareerEmailUnsubscribe(TALENT);
  assert.equal(verifyCareerEmailUnsubscribe(TALENT, token), true);
  assert.equal(verifyCareerEmailUnsubscribe(TALENT, token.toUpperCase()), true);
  assert.equal(verifyCareerEmailUnsubscribe(OTHER, token), false);
  assert.equal(verifyCareerEmailUnsubscribe(TALENT, ""), false);
});

test("a CRM unsubscribe link cannot stop career emails, nor the other way round", () => {
  assert.notEqual(signCareerEmailUnsubscribe(TALENT), signCrmBroadcastUnsubscribe(TALENT));
  assert.equal(verifyCareerEmailUnsubscribe(TALENT, signCrmBroadcastUnsubscribe(TALENT)), false);
});

test("the footer offers the unsubscribe link only when given one", () => {
  const url = "https://matchharper.com/api/email/career-unsubscribe?u=a&t=b";
  assert.equal(harperEmailFooterText(), HARPER_EMAIL_FOOTER_TEXT);
  assert.ok(harperEmailFooterText({ unsubscribeUrl: url }).endsWith(`Or unsubscribe: ${url}`));
  assert.doesNotMatch(buildHarperEmailFooterHtml(), /unsubscribe/);
  const html = buildHarperEmailFooterHtml({ unsubscribeUrl: url });
  assert.match(html, /href="https:\/\/matchharper\.com\/api\/email\/career-unsubscribe\?u=a&amp;t=b"/);
  assert.match(html, />unsubscribe<\/a>\.<\/p>/);
});
