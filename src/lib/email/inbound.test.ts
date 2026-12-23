import assert from "node:assert/strict";
import test from "node:test";
import { classifyInboundEmailJob } from "./inbound";

test("classifies per-thread organization introduction addresses as capture-only", () => {
  const originalDomain = process.env.EMAIL_REPLY_DOMAIN;
  process.env.EMAIL_REPLY_DOMAIN = "reply.matchharper.com";

  try {
    assert.deepEqual(
      classifyInboundEmailJob({
        ccAddresses: [
          "Harper capture <intro+abc_def-123456@reply.matchharper.com>",
        ],
        toAddresses: ["candidate@example.com"],
      }),
      {
        kind: "org_intro_capture",
        metadata: {
          orgIntroCapture: {
            matchedAddresses: [
              "intro+abc_def-123456@reply.matchharper.com",
            ],
            source: "inbound_email",
          },
        },
      }
    );
  } finally {
    if (originalDomain === undefined) {
      delete process.env.EMAIL_REPLY_DOMAIN;
    } else {
      process.env.EMAIL_REPLY_DOMAIN = originalDomain;
    }
  }
});

test("does not classify lookalike organization capture addresses on another domain", () => {
  assert.deepEqual(
    classifyInboundEmailJob({
      ccAddresses: [],
      toAddresses: ["intro+abc_def-123456@example.com"],
    }),
    { kind: "reply", metadata: {} }
  );
});

test("company reply namespace wins over talent/referral routing only on the configured domain", () => {
  assert.deepEqual(classifyInboundEmailJob({ toAddresses: ["company+abcdefghijklmnop@reply.matchharper.com"], ccAddresses: ["intro@matchharper.com"] }),
    { kind: "reply", metadata: { companyEmail: true } });
  assert.deepEqual(classifyInboundEmailJob({ toAddresses: ["company+abcdefghijklmnop@other.example"], ccAddresses: [] }),
    { kind: "reply", metadata: {} });
});

test("routes replies to an external invitation to the web runtime only", () => {
  assert.deepEqual(
    classifyInboundEmailJob({
      ccAddresses: [],
      toAddresses: ["Harper <candidate+abc_def-1234567@reply.matchharper.com>"],
    }),
    { kind: "reply", metadata: { externalCandidateEmail: true } }
  );
  assert.deepEqual(
    classifyInboundEmailJob({ ccAddresses: [], toAddresses: ["candidate+abc_def-1234567@example.com"] }),
    { kind: "reply", metadata: {} }
  );
});

test("routes replies in a /network conversation to the /network Harper, on the reply domain only", () => {
  const address = "network+0123456789abcdef0123456789abcdef@reply.matchharper.com";
  assert.deepEqual(classifyInboundEmailJob({ ccAddresses: [], toAddresses: [`Harper <${address}>`] }),
    { kind: "reply", metadata: { networkEmail: true } });
  assert.deepEqual(classifyInboundEmailJob({ ccAddresses: [], toAddresses: ["network+0123456789abcdef0123456789abcdef@other.example"] }),
    { kind: "reply", metadata: {} });
});

test("routes a reply of someone who is not a member to their own Harper, on the reply domain only", () => {
  const address = "ask+0123456789abcdef0123456789abcdef@reply.matchharper.com";
  assert.deepEqual(classifyInboundEmailJob({ ccAddresses: [], toAddresses: [`Harper <${address}>`] }),
    { kind: "reply", metadata: { guestEmail: true } });
  assert.deepEqual(classifyInboundEmailJob({ ccAddresses: [], toAddresses: ["ask+0123456789abcdef0123456789abcdef@other.example"] }),
    { kind: "reply", metadata: {} });
});
