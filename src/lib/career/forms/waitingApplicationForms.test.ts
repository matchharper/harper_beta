import assert from "node:assert/strict";
import test from "node:test";
import { waitingApplicationFormFact, waitingApplicationForms } from "./waitingApplicationForms";

const forms = [{ formId: 41, title: "Company A · Engineer", messageId: 95 }];
const reply = (id: number, content: string) => ({ id, content, created_at: "2026-12-10T05:03:00Z" });

test("a form shown once, then written past, is waiting", () => {
  assert.deepEqual(waitingApplicationForms({
    messageId: 120, forms, replies: [reply(100, "Ready to send.\n\n[[form:41]]")], written: [{ id: 90 }],
  }), [{ formId: 41, title: "Company A · Engineer", shownAt: "2026-12-10T05:03:00Z" }]);
  // A form in a group placement counts as shown.
  assert.equal(waitingApplicationForms({
    messageId: 120, forms, replies: [reply(100, "[[forms:[40,41]]]")], written: [],
  }).length, 1);
});

test("it is asked about once: not after a second message, not once shown again", () => {
  // The person already wrote once since the form was shown.
  assert.deepEqual(waitingApplicationForms({
    messageId: 120, forms, replies: [reply(100, "[[form:41]]")], written: [{ id: 110 }],
  }), []);
  // A later reply already showed it again.
  assert.deepEqual(waitingApplicationForms({
    messageId: 120, forms, replies: [reply(100, "[[form:41]]"), reply(115, "Shall I go on?\n\n[[form:41]]")], written: [],
  }), []);
});

test("a form no reply showed, or one shown after this message, is not one they wrote past", () => {
  assert.deepEqual(waitingApplicationForms({ messageId: 120, forms, replies: [reply(100, "No form here.")], written: [] }), []);
  assert.deepEqual(waitingApplicationForms({ messageId: 120, forms, replies: [reply(125, "[[form:41]]")], written: [] }), []);
  // A revision saved after this message is not one they wrote past.
  assert.deepEqual(waitingApplicationForms({
    messageId: 120, forms: [{ ...forms[0], messageId: 121 }], replies: [reply(100, "[[form:41]]")], written: [],
  }), []);
  // A marker quoted inside text is not a placement.
  assert.deepEqual(waitingApplicationForms({ messageId: 120, forms, replies: [reply(100, "Use `[[form:41]]` to show it.")], written: [] }), []);
});

test("the fact names the form and when it was shown", () => {
  const fact = waitingApplicationFormFact({ formId: 41, title: "Company A · Engineer", shownAt: "2026-12-10T05:03:00Z" }, "Asia/Seoul");
  assert.match(fact, /form 41 \("Company A · Engineer"\)/);
  assert.match(fact, /2026-12-10 14:03/);
  assert.match(fact, /first they wrote after it/);
});
