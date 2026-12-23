/**
 * A mail from someone who is not a member, from the mail job to their Harper's answer: the token names them, the
 * unsubscribe button stops everything without a turn, and their mail is in the thread before the turn runs.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";
process.env.EMAIL_REPLY_TOKEN_SECRET ||= "test-reply-token-secret";

const ARA = "aaaaaaaa-0000-4000-a000-000000000001";
const OWNER = "worker-1";

async function setup() {
  const [inbound, turn, guests, stores, local, requests, address] = await Promise.all([
    import("./guestInbound"), import("./guestTurn"), import("@/lib/connections/guests"), import("@/lib/connections/store"),
    import("@/lib/connections/localStore"), import("@/lib/connections/requests"), import("@/lib/connections/guestAddress"),
  ]);
  const store = new local.LocalConnectionStore(mkdtempSync(join(tmpdir(), "guest-inbound-")));
  stores.setConnectionStore(store);
  await stores.turnConnectionsOn(store, ARA);
  const fake = new FakeAdmin({
    talent_users: [{ user_id: ARA, name: "Ara Kim", email: "ara@acme.test", headline: "Founder", location: "Seoul" }],
    talent_setting: [{ user_id: ARA, profile_visibility: "open", engagement_types: [] }],
    talent_experiences: [], talent_educations: [], external_contact_suppressions: [],
    email_reply_jobs: [1, 2, 3, 4].map(n => ({ id: `job-${n}`, status: "processing", locked_by: OWNER, worker_target: "vercel_queue" })),
  });
  const admin = fake.asClient();
  const request = await requests.makeRequest(store, { home: { kind: "person", id: ARA }, slug: "brand-designer", actorId: ARA });
  await store.writeFile(requests.requestFile(request.id, requests.REQUEST_FILE), "A brand designer.", null, ARA);
  await store.writeFile(requests.requestFile(request.id, requests.SHARE_FILE), "A founder looks for a brand designer.", null, ARA);
  await requests.startLooking(store, { requestId: request.id, reach: "asked", actorId: ARA, byPerson: true });
  const guest = await guests.guestFor(store, { email: "hana@studio.test", name: "Hana Jung", addedBy: ARA, locale: "en", timeZone: "Asia/Seoul" });
  await requests.askPeople(store, { requestId: request.id, actorId: ARA, people: [{ personId: guest.id, why: "Ara named her." }], mayReach: async () => null });
  const turns: string[] = [];
  const sent: string[] = [];
  turn.setGuestTurn({
    write: async input => { turns.push(input.messages.at(-1)!.content); return "Thank you, noted."; },
    send: async mail => { sent.push(mail.text); },
  });
  const mail = (job: string, over: Record<string, unknown> = {}) => ({
    admin, owner: OWNER, job: { id: job }, inbound: {}, received: { message_id: `<${job}@studio.test>` },
    body: "Sounds interesting. Who is asking?", subject: "Re: A brand designer", sender: "hana@studio.test",
    recipients: [address.guestReplyAddress(guest.token)], automated: null, ...over,
  }) as unknown as Parameters<typeof inbound.processGuestEmailReply>[0];
  const job = (id: string) => fake.tables.email_reply_jobs.find(row => row.id === id)!;
  return { inbound, guests, store, fake, guest, turns, sent, mail, job, address };
}

test("their reply is kept in the thread and answered by their Harper in the same job", async () => {
  const { inbound, guests, store, guest, turns, sent, mail, job } = await setup();
  await inbound.processGuestEmailReply(mail("job-1"));
  assert.deepEqual(turns, ["Sounds interesting. Who is asking?"]);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Thank you, noted\.\n\n—\nIf you would rather not hear from Harper again/);
  assert.deepEqual([job("job-1").status, job("job-1").skip_reason], ["skipped", "guest_reply_handled"]);
  assert.deepEqual((await guests.guestMails(store, guest.id)).map(item => item.from), ["guest", "harper"]);
  // The job delivered again (claimed anew): their mail is not in the thread twice, and no second answer goes out.
  job("job-1").locked_by = OWNER;
  await inbound.processGuestEmailReply(mail("job-1"));
  assert.equal(sent.length, 1);
  assert.equal((await guests.guestMails(store, guest.id)).length, 2);
  // Answered from another account of theirs: the token is what names them, and Harper is told which address it came from.
  await inbound.processGuestEmailReply(mail("job-2", { sender: "Hana@Gmail.test", body: "Writing from my other address." }));
  assert.match(turns.at(-1)!, /^\(sent from hana@gmail\.test\) Writing from my other address\./);
});

test("their reply and a note that come at once are answered one after the other, the second seeing the first's mail", async () => {
  const { inbound, guests, store, guest, mail, sent } = await setup();
  const turn = await import("./guestTurn");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const seen: string[] = [];
  turn.setGuestTurn({
    write: async input => {
      seen.push(input.messages.map(message => `${message.role}: ${message.content}`).join("\n"));
      if (seen.length > 1) return "Thank you, I told them.";
      await gate;
      return "They can talk on Thursday at three.";
    },
    send: async out => { sent.push(out.text); },
  });
  const pause = () => new Promise(resolve => setTimeout(resolve, 60));
  const first = turn.runGuestTurn({ admin: mail("job-1").admin as never, guestId: guest.id, key: "wake-1", notice: "The asking side passed on a note." });
  await pause();
  const second = inbound.processGuestEmailReply(mail("job-1", { body: "Yes, Thursday is fine." }));
  await pause();
  assert.equal(seen.length, 1, "the second turn waits for the first");
  release();
  await Promise.all([first, second]);
  // Their mail went into the thread when its turn began, so the turn that answers it reads Harper's mail before it.
  assert.deepEqual((await guests.guestMails(store, guest.id)).map(item => item.from), ["notice", "harper", "guest", "harper"]);
  assert.match(seen[1], /assistant: [^]*They can talk on Thursday at three\.[^]*user: Yes, Thursday is fine\.$/);
  assert.equal(sent.length, 2);
  assert.equal(await store.readFile(`guest-busy/${guest.id}`), null);
});

test("no count keeps a request from someone who did not answer: their Harper reads the mail so far, and a new subject begins a new conversation", async () => {
  const { inbound, guests, store, guest, mail } = await setup();
  const turn = await import("./guestTurn");
  const admin = mail("job-1").admin as never;
  const out: Array<{ subject: string; headers: Record<string, string> }> = [];
  const said: string[] = [];
  const inputs: string[] = [];
  turn.setGuestTurn({
    write: async input => { inputs.push(input.systemBlocks.map(block => block.text).join("\n")); return said.shift()!; },
    send: async sent => { out.push({ subject: sent.subject, headers: sent.headers }); },
  });
  said.push("Subject: A brand designer for a founder\n\nHello Hana.");
  await turn.runGuestTurn({ admin, guestId: guest.id, key: "wake-1", notice: "A request from someone else reached this person." });
  assert.match(inputs[0], /## Mail with this person so far\nNo mail has gone to them yet\./);
  // They did not answer. Nothing in code holds the next request back: it reaches their Harper, which sees what went before.
  assert.equal(await guests.guestMayBeAsked((await guests.guestById(store, guest.id))!, { stopped: async () => false }), true);
  said.push("PASS");
  assert.equal(await turn.runGuestTurn({ admin, guestId: guest.id, key: "wake-2", notice: "Another request reached this person." }), null);
  assert.match(inputs[1], /## Mail with this person so far\n- [^\n]+ · you wrote to them: A brand designer for a founder\nNothing has come back from them\./);
  assert.equal(out.length, 1);
  // One that is worth it goes under its own subject, not as a reply to the mail they let pass.
  said.push("Subject: Your packaging work, and a paid week on it\n\nHello again.");
  await turn.runGuestTurn({ admin, guestId: guest.id, key: "wake-3", notice: "A third request reached this person." });
  assert.equal(out[1].subject, "Your packaging work, and a paid week on it");
  assert.equal(out[1].headers["In-Reply-To"], undefined);
  // Their answer is answered in the conversation they wrote in, whatever subject Harper writes.
  said.push("Subject: Something else\n\nThank you.");
  await inbound.processGuestEmailReply(mail("job-1", { subject: "Re: Your packaging work, and a paid week on it", body: "Tell me more." }));
  assert.equal(out[2].subject, "Re: Your packaging work, and a paid week on it");
  assert.equal(out[2].headers["In-Reply-To"], "<job-1@studio.test>");
  // A later mail nobody's mail started, without a subject line, goes on under the last one; the model reads a subject only where one began.
  said.push("They would like to meet.");
  await turn.runGuestTurn({ admin, guestId: guest.id, key: "wake-4", notice: "The asking side decided to meet." });
  assert.equal(out[3].subject, "Re: Your packaging work, and a paid week on it");
  const read = turn.guestTranscript(await guests.guestMails(store, guest.id)).filter(message => message.role === "assistant").map(message => message.content);
  assert.deepEqual(read.map(content => /^Subject: /.test(content)), [true, true, false, false]);
  assert.match(inputs[4], /· they wrote to you\n/);
});

test("the unsubscribe button stops all mail to them without a turn, and automatic mail gets no answer", async () => {
  const { inbound, guests, store, fake, guest, turns, sent, mail, job, address } = await setup();
  await assert.rejects(inbound.processGuestEmailReply(mail("job-1", { automated: "auto_submitted" })), /auto_submitted/);
  await inbound.processGuestEmailReply(mail("job-2", { recipients: [address.guestReplyAddress("0123456789abcdef0123456789abcdef")] }));
  assert.equal(job("job-2").skip_reason, "guest_reply_alias_not_found");
  await inbound.processGuestEmailReply(mail("job-3", { subject: " Unsubscribe ", body: "", automated: "auto_submitted" }));
  assert.equal(job("job-3").skip_reason, "guest_unsubscribed");
  assert.ok((await guests.guestById(store, guest.id))!.stoppedAt);
  assert.equal(fake.tables.external_contact_suppressions.length, 1);
  // Nothing reaches them after it, and a later mail of theirs starts no turn.
  await inbound.processGuestEmailReply(mail("job-4"));
  assert.equal(job("job-4").skip_reason, "guest_stopped");
  assert.deepEqual([turns.length, sent.length], [0, 0]);
  assert.equal(await guests.guestMayBeAsked((await guests.guestById(store, guest.id))!, { stopped: async () => false }), false);
});
