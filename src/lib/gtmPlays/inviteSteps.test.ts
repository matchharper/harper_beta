import assert from "node:assert/strict";
import test from "node:test";
import { parseSignupNext } from "./agent/signupMove";
import { INVITE_STEPS, detailSignupQuery, inviteItemOf, isInviteStep, webLink } from "./inviteSteps";

test("the posting asked for on a mail's page: a small number from 1", () => {
  assert.equal(inviteItemOf("2"), 2);
  assert.equal(inviteItemOf(["3", "1"]), 3);
  assert.equal(inviteItemOf(" 1 "), 1);
  for (const value of ["0", "-1", "1.5", "abc", "", "123", undefined, null, 2]) assert.equal(inviteItemOf(value), null, String(value));
});

test("the steps a mail's page and sign-in report", () => {
  for (const step of INVITE_STEPS) assert.equal(isInviteStep(step), true);
  assert.equal(isInviteStep("opened"), false);
  assert.equal(isInviteStep(undefined), false);
});

test("an opened posting's 맡기기 carries Harper applying to it; a customer's Role keeps the link's own step", () => {
  const none = parseSignupNext({});
  assert.equal(
    detailSignupQuery({ kind: "external", url: "https://jobs.example.com/roles/42?src=x" }, none),
    "next=apply_on_behalf&posting=https%3A%2F%2Fjobs.example.com%2Froles%2F42%3Fsrc%3Dx",
  );
  // An outside posting's own step wins over the link's (Ashley's link may have named another posting).
  const linked = parseSignupNext({ next: "connect_request", posting: "https://jobs.example.com/roles/7" });
  assert.match(detailSignupQuery({ kind: "external", url: "https://jobs.example.com/roles/42" }, linked), /^next=apply_on_behalf&posting=/);
  assert.equal(detailSignupQuery({ kind: "customer", url: null }, none), "");
  assert.equal(detailSignupQuery({ kind: "customer", url: null }, linked), "next=connect_request&posting=https%3A%2F%2Fjobs.example.com%2Froles%2F7");
  // An outside posting without a link has nothing to name.
  assert.equal(detailSignupQuery({ kind: "external", url: null }, none), "");
  // 12/10: a customer's own Role, opened from the list, names itself by its id: its 지원하기 is about this Role.
  const role = "11111111-1111-4111-8111-111111111111";
  assert.equal(detailSignupQuery({ kind: "customer", url: null, roleId: role }, linked), `next=connect_request&posting=role%3A${role}`);
  assert.equal(detailSignupQuery({ kind: "customer", url: null, roleId: "not-a-role" }, none), "");
  const parsed = parseSignupNext({ next: "connect_request", posting: `role:${role.toUpperCase()}` });
  assert.deepEqual(parsed, { step: "connect_request", posting: `role:${role}`, question: null });
});

test("a posting's link is shown only as a web address", () => {
  assert.equal(webLink("https://jobs.example.com/roles/42"), "https://jobs.example.com/roles/42");
  assert.equal(webLink(" http://jobs.example.com "), "http://jobs.example.com/");
  for (const value of ["javascript:alert(1)", "data:text/html,x", "mailto:a@b.c", "not a url", "", null]) assert.equal(webLink(value), null, String(value));
});
