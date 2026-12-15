import assert from "node:assert/strict";
import test from "node:test";
import { seedListUnsubscribeHeaders } from "./seedChecks";
import { REAL_MAIL_UNSUBSCRIBE_HEADER, realMailUnsubscribeHeaders, unsubscribeHeaders, type UnsubscribeHeaderForm } from "./unsubscribeHeader";

const url = "https://jobs.talentharper.com/u/m1/t1";
const from = "ashley@talentharper.com";

test("the four header forms", () => {
  assert.deepEqual(unsubscribeHeaders("full", url, from), {
    "List-Unsubscribe": `<${url}>, <mailto:${from}?subject=unsubscribe>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
  assert.deepEqual(unsubscribeHeaders("none", url, from), {});
  assert.deepEqual(unsubscribeHeaders("mailto_only", url, from), { "List-Unsubscribe": `<mailto:${from}?subject=unsubscribe>` });
  assert.deepEqual(unsubscribeHeaders("web_only", url, from), { "List-Unsubscribe": `<${url}>` });
});

test("real mail takes the switch; the seed checks' control arm sends exactly the real mail's headers", () => {
  assert.deepEqual(realMailUnsubscribeHeaders(url, from), unsubscribeHeaders(REAL_MAIL_UNSUBSCRIBE_HEADER, url, from));
  for (const form of ["full", "none", "mailto_only", "web_only"] as UnsubscribeHeaderForm[]) {
    assert.deepEqual(seedListUnsubscribeHeaders("control", url, from, form), realMailUnsubscribeHeaders(url, from, form), form);
  }
  // The other arms keep their own headers whatever the real form.
  assert.deepEqual(seedListUnsubscribeHeaders("no_list_unsubscribe", url, from, "full"), {});
  assert.deepEqual(seedListUnsubscribeHeaders("header_mailto_only", url, from, "none"), unsubscribeHeaders("mailto_only", url, from));
  assert.deepEqual(seedListUnsubscribeHeaders("optout_by_reply", url, from, "none"), unsubscribeHeaders("full", url, from));
});
