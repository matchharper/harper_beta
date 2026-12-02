import assert from "node:assert/strict";
import test from "node:test";
import { GMAIL_NOT_GOOGLE_FACT, readGmailOfferFacts } from "./gmailOffer";

/** Answers the last-card read with `shownAt` and records its filters. */
function adminWith(shownAt: string | null, seen: string[] = []) {
  return {
    from(table: string) {
      const chain: any = new Proxy({}, {
        get(_target, prop: string) {
          if (prop === "maybeSingle") return async () => ({ data: shownAt ? { created_at: shownAt } : null, error: null });
          return (...args: unknown[]) => { seen.push(`${table}.${prop}:${JSON.stringify(args)}`); return chain; };
        },
      });
      return chain;
    },
  } as never;
}

const base = { userId: "talent-1", conversationId: "conversation-1", email: "a@example.com", timeZone: "Asia/Seoul" };

test("a Google mailbox with no card shown yet is told the card can connect it", async () => {
  const seen: string[] = [];
  const facts = await readGmailOfferFacts({ ...base, admin: adminWith(null, seen), isGoogleMail: async () => true });
  assert.equal(facts.length, 1);
  assert.match(facts[0], /not connected/);
  assert.match(facts[0], /has not shown/);
  assert.ok(seen.some(line => line.includes('like:["content","%[[integration:gmail%"]')), "reads Harper's Gmail cards");
  assert.ok(seen.some(line => line.includes('eq:["conversation_id","conversation-1"]')));
});

test("once shown, the fact says when, so Harper doesn't ask again", async () => {
  const facts = await readGmailOfferFacts({ ...base, admin: adminWith("2026-12-02T03:00:00Z"), isGoogleMail: async () => true });
  assert.match(facts[0], /showed them the Gmail read card/);
  assert.doesNotMatch(facts[0], /has not shown/);
});

test("a mailbox Gmail cannot connect is said so, whatever was shown", async () => {
  assert.deepEqual(await readGmailOfferFacts({ ...base, admin: adminWith(null), isGoogleMail: async () => false }), [GMAIL_NOT_GOOGLE_FACT]);
  assert.deepEqual(await readGmailOfferFacts({ ...base, admin: adminWith("2026-12-02T03:00:00Z"), isGoogleMail: async () => false }), [GMAIL_NOT_GOOGLE_FACT]);
});
