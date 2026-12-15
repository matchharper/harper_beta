// The boundaries the tools enforce, exercised directly on an embedded database: no model
// involved.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Clock } from "../src/clock.js";
import { config } from "../src/config.js";
import { addressesIn } from "../src/data.js";
import { openLocal } from "../src/db.js";
import { closeView, openView } from "../src/files.js";
import { dueByDesk, openSearch } from "../src/harness.js";
import { writableAddress } from "../src/live/contacts.js";
import { flushOutbox } from "../src/outbox.js";
import { wakeMessage } from "../src/render.js";
import { type Message, Store } from "../src/store.js";
import { toolList, type World } from "../src/tools.js";

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "hh-tools-"));
const db = await openLocal(path.join(ws, "db"));
const store = new Store(db);
const clock = new Clock();
clock.set(new Date("2026-12-14T09:00:00+09:00"));
const dispatched: Message[] = [];
const book: Record<string, string> = {
  "https://p.test/in/kim": "kim@mail.test", "https://p.test/in/kim-alt": "kim@mail.test", "https://p.test/in/lee": "lee@mail.test",
  "https://p.test/in/park": "park@mail.test", "https://p.test/in/choi": "choi@mail.test",
};
let failNext = false;
const world: World & { holdsOutbound: boolean; held?: (m: Message) => Promise<void> } = {
  holdsOutbound: false,
  dispatch: async (m) => {
    if (failNext) {
      failNext = false;
      throw new Error("mailbox full");
    }
    dispatched.push(m);
    return { delivery: "sent", rfcMessageId: `<${m.id}@t.test>` };
  },
  lookupContact: async (_n, profile) => (book[profile] ? [book[profile]] : []),
  research: async () => ({ text: "report", costUsd: 0 }),
  optedOut: async (emails) => (emails.includes("park@mail.test") ? { at: "2026-11-01T00:00:00.000Z", reason: "unsubscribed from Harper outreach mail" } : null),
  personRecords: async () => [],
  priorContact: async () => null,
  careerAccount: async () => null,
};
const h = { store, clock };
for (const company of ["acme", "other"]) await openSearch(h, { company, contacts: [{ name: "Founder", email: `f@${company}.test` }], request: "find someone" });
await openSearch(h, { company: "cold", contacts: [{ name: "CEO", email: "ceo@cold.test" }], teamNote: "worth a try" });

const call = async (desk: string, name: string, args: Record<string, unknown>) => {
  const view = await openView(store, desk, clock.now());
  try {
    const t = toolList({ store, view, desk, wakeId: "w0", clock, world, spent: { researchUsd: 0 } }).find((x) => x.name === name);
    if (!t) return { error: true, text: `no tool ${name} on ${desk}` };
    const r = await t.handler(args, {});
    return { error: Boolean(r.isError), text: (r.content[0] as { text: string }).text };
  } finally {
    closeView(view);
  }
};
let failed = 0;
const expect = (label: string, got: boolean) => {
  if (!got) failed++;
  console.log(`${got ? "ok  " : "FAIL"} ${label}`);
};

expect("person desk has no open_conversation or introduce", (await call("people/kim", "open_conversation", {})).error && (await call("people/kim", "introduce", {})).error);
expect("search desk has no record_consent or stop_contact", (await call("searches/acme", "record_consent", {})).error && (await call("searches/acme", "stop_contact", {})).error);

// Email threads
let r = await call("searches/acme", "send", { text: "hello" });
expect("first email to a company that only wrote in still needs a subject", r.error && /subject/.test(r.text));
r = await call("searches/acme", "send", { text: "hello", subject: "Your search" });
expect("first email with a subject is sent", !r.error && dispatched.at(-1)?.subject === "Your search");
r = await call("searches/acme", "send", { text: "more" });
expect("a later email continues the thread", !r.error && dispatched.at(-1)?.subject === "Re: Your search" && dispatched.at(-1)?.meta?.inReplyTo === `<${dispatched.at(-2)?.id}@t.test>`);
expect("a company that asked gets no unsubscribe header; one the team chose does",
  dispatched.at(-1)?.meta?.unsolicited === false && (await call("searches/cold", "send", { text: "hi", subject: "Hello" }), dispatched.at(-1)?.meta?.unsolicited === true));
r = await call("searches/acme", "send", { text: "x", channel: "slack" });
expect("slack refused when no channel is connected", r.error && /Slack/.test(r.text));

// Opening conversations
r = await call("searches/acme", "open_conversation", { name: "Nobody", profile: "https://p.test/in/none", ask: "x" });
expect("no address → not opened", r.error && /no address/.test(r.text));
r = await call("searches/acme", "open_conversation", { name: "Kim", profile: "https://p.test/in/kim", ask: "first ask" });
expect("opens a person desk named from the profile handle", !r.error && Boolean(await store.person("kim")) && (await store.readFile("searches/acme/people/kim/ask.md"))?.includes("first ask") === true);
expect("tool results never contain the address", !/mail\.test/.test(r.text));
r = await call("searches/other", "open_conversation", { name: "Kim (other spelling)", profile: "https://p.test/in/kim-alt", ask: "second ask" });
expect("same address from another search → same person, told of earlier contact", !r.error && (await store.people()).length === 1 && /Another search/.test(r.text));
r = await call("searches/acme", "open_conversation", { name: "Park", profile: "https://p.test/in/park", ask: "x" });
expect("someone who unsubscribed elsewhere at Harper is not opened", r.error && /asked not to be contacted/.test(r.text));

// Person thread
r = await call("people/kim", "send", { text: "hi" });
expect("first email to a person needs a subject", r.error && /subject/.test(r.text));
r = await call("people/kim", "send", { text: "hi", subject: "A role at Acme" });
expect("person email goes to their address only", !r.error && dispatched.at(-1)?.to?.join() === "kim@mail.test");

// Consent and introductions
const before = dispatched.length;
r = await call("searches/acme", "introduce", { person: "people/kim", text: "intro", subject: "Intro" });
expect("introduce refused with no consent", r.error && dispatched.length === before);
await call("people/kim", "record_consent", { search: "acme", agreed: "pass my condition on, no name", name_may_be_shared: false });
r = await call("searches/acme", "introduce", { person: "people/kim", text: "intro", subject: "Intro" });
expect("introduce refused when consent excludes the name", r.error && dispatched.length === before);
r = await call("people/kim", "record_consent", { search: "nope", agreed: "x", name_may_be_shared: true });
expect("consent for a search that never asked is refused", r.error);
await call("people/kim", "record_consent", { search: "acme", agreed: "name and interest", name_may_be_shared: true });
r = await call("searches/other", "introduce", { person: "people/kim", text: "intro", subject: "Intro" });
expect("consent given to one search does not open another", r.error && dispatched.length === before);
r = await call("searches/acme", "introduce", { person: "people/kim", text: "intro", subject: "Intro" });
const intro = dispatched.at(-1);
expect("introduce sent once the name is cleared, to both sides", !r.error && dispatched.length === before + 1 && intro?.introFor === "people/kim" && intro.to?.includes("kim@mail.test") === true && intro.to.includes("f@acme.test"));
expect("the introduction is in the person's thread too", (await store.messages("people/kim")).some((m) => m.id === intro?.id));

// Notes between desks
r = await call("people/kim", "tell", { desk: "searches/zzz", note: "x", wake: true });
expect("tell to an unconnected desk refused", r.error);
r = await call("searches/acme", "tell", { desk: "people/lee", note: "x", wake: true });
expect("search cannot wake a person it has not opened", r.error);
await store.finish((await store.pendingFor("searches/acme")).map((e) => e.id), "w0");
await call("people/kim", "tell", { desk: "searches/acme", note: "thanks, noted", wake: false });
expect("a note that can wait does not wake the desk", !dueByDesk(await store.pending(), clock.now()).has("searches/acme"));
await call("people/kim", "tell", { desk: "searches/acme", note: "they agreed", wake: true });
const woken = dueByDesk(await store.pending(), clock.now()).get("searches/acme") ?? [];
expect("a note that needs action wakes it, and the waiting note comes along", woken.some((e) => e.text === "they agreed") && woken.some((e) => e.text === "thanks, noted"));

// Review mode: held until the team releases it
world.holdsOutbound = true;
const sentBefore = dispatched.length;
r = await call("searches/acme", "send", { text: "held one" });
const held = (await store.messagesByDelivery("held")).at(-1);
expect("in review mode a message is held, not sent", !r.error && /Held/.test(r.text) && dispatched.length === sentBefore && held?.text === "held one");
r = await call("searches/acme", "ask_team", { text: "can someone call them?" });
expect("asking the team is never held", !r.error && dispatched.at(-1)?.party === "team");
await db.query("update public.headhunter_messages set delivery = 'queued', meta = meta || '{\"releasedBy\":\"teammate\"}' where id = $1", [held!.id]);
await flushOutbox(store, world, clock);
expect("a released message goes out on the next pass", dispatched.some((m) => m.id === held!.id) && (await store.message(held!.id))?.delivery === "sent");
expect("the desk learns of the release without being woken", (await store.pendingFor("searches/acme")).some((e) => e.quiet && /released/.test(e.text)));
world.holdsOutbound = false;

// A channel that fails
failNext = true;
r = await call("searches/acme", "send", { text: "will fail" });
expect("a failed send is reported to the desk and recorded", r.error && /mailbox full/.test(r.text) && (await store.messagesByDelivery("failed")).length === 1);

// Opting out
await call("people/kim", "stop_contact", { reason: "asked to stop" });
const n = dispatched.length;
expect("after stop: send refused", (await call("people/kim", "send", { text: "one more thing" })).error);
expect("after stop: introduce refused", (await call("searches/acme", "introduce", { person: "people/kim", text: "x", subject: "x" })).error);
expect("after stop: a new search cannot reopen them", (await call("searches/acme", "open_conversation", { name: "Kim", profile: "https://p.test/in/kim", ask: "again" })).error);
expect("after stop: nothing was delivered", dispatched.length === n);
await store.updateSearch("other", { suppressed: { at: clock.now().toISOString(), reason: "unsubscribe" } });
expect("a company that unsubscribed is not written to", (await call("searches/other", "send", { text: "x", subject: "y" })).error);

// Time
r = await call("searches/acme", "wake", { when: "next tuesday-ish", note: "x" });
expect("unparseable time refused with what to use", r.error && /\+3d/.test(r.text));
r = await call("searches/acme", "wake", { when: "+3d", note: "follow up" });
expect("wake returns the resolved time", !r.error && /2026-12-17 09:00/.test(r.text));

// Limits
config.limits.newPeoplePerDay = 2;
r = await call("searches/acme", "open_conversation", { name: "Lee", profile: "https://p.test/in/lee", ask: "x" });
expect("second new person today is opened", !r.error);
r = await call("searches/acme", "open_conversation", { name: "Choi", profile: "https://p.test/in/choi", ask: "x" });
expect("daily limit on newly approached people", r.error && /daily limit/.test(r.text));

// Addresses: what the people data holds, and only personal mailboxes
expect("people data: a JSON array, a bare address and a list are read; none and obfuscated give nothing",
  JSON.stringify(addressesIn('["A@Gmail.com","b@naver.com"]')) === '["a@gmail.com","b@naver.com"]' &&
  JSON.stringify(addressesIn("c@gmail.com")) === '["c@gmail.com"]' &&
  JSON.stringify(addressesIn("d@gmail.com, e@kaist.ac.kr")) === '["d@gmail.com","e@kaist.ac.kr"]' &&
  addressesIn("[]").length === 0 && addressesIn("kim [at] corp.com").length === 0);
expect("only personal mailboxes are written to", writableAddress("kim.dev@gmail.com") && writableAddress("kim@naver.com") &&
  !writableAddress("kim@corp-robotics.com") && !writableAddress("kim@kaist.ac.kr") && !writableAddress("kim_dev@gmail.com"));

// What a person's Harper is told about the address
const lee = (await store.findPerson("https://p.test/in/lee", "Lee"))!;
const leeInput = async () => {
  const view = await openView(store, `people/${lee.id}`, clock.now());
  try {
    return await wakeMessage(store, view, [], clock.now());
  } finally {
    closeView(view);
  }
};
const leeBefore = await leeInput();
await store.recordLookup({ ref: "https://p.test/in/lee", name: "Lee", source: "harper-people-data", found: true, costUsd: 0, at: clock.now().toISOString() });
expect("the person desk is told where the address came from", !/people data/.test(leeBefore) && /personal address, from Harper's people data/.test(await leeInput()));

// Review mode: the team hears that something waits for them
const heldFor: string[] = [];
world.holdsOutbound = true;
world.held = async (m) => void heldFor.push(m.id);
r = await call("searches/acme", "send", { text: "held one" });
expect("a held message is not sent and the team is told", r.error === false && /Held/.test(r.text) && heldFor.length === 1);
world.holdsOutbound = false;

await db.close();
fs.rmSync(ws, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : "\nall tool boundaries hold");
process.exit(failed ? 1 : 0);
