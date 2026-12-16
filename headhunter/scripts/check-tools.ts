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
import { dueByDesk, ensureReview, ingest, openSearch } from "../src/harness.js";
import { writableAddress } from "../src/live/contacts.js";
import { flushOutbox } from "../src/outbox.js";
import { systemPrompt, wakeMessage } from "../src/render.js";
import { type Message, REVIEW_DESK, Store } from "../src/store.js";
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
    const t = toolList({ store, view, desk, wakeId: "w0", clock, world }).find((x) => x.name === name);
    if (!t) return { error: true, text: `no tool ${name} on ${desk}` };
    const r = await t.handler(args);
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
let r = await call("searches/acme", "send", { text: "hello", for_team: "첫 답장" });
expect("first email to a company that only wrote in still needs a subject", r.error && /subject/.test(r.text));
const toOutside = () => dispatched.filter((m) => m.party !== "team");
const sentTo = (i: number) => toOutside().at(i);
r = await call("searches/acme", "send", { text: "hello", subject: "Your search" });
expect("the first message to a company needs a line for the team", r.error && /for_team/.test(r.text));
r = await call("searches/acme", "send", { text: "hello", subject: "Your search", for_team: "첫 답장" });
expect("first email with a subject is sent, and the team hears of it", !r.error && sentTo(-1)?.subject === "Your search" && dispatched.at(-1)?.text === "첫 답장" && dispatched.at(-1)?.meta?.kind === "report");
r = await call("searches/acme", "send", { text: "more" });
expect("a later email continues the thread", !r.error && sentTo(-1)?.subject === "Re: Your search" && sentTo(-1)?.meta?.inReplyTo === `<${sentTo(-2)?.id}@t.test>`);
expect("a company that asked gets no unsubscribe header; one the team chose does",
  sentTo(-1)?.meta?.unsolicited === false && (await call("searches/cold", "send", { text: "hi", subject: "Hello", for_team: "첫 연락" }), sentTo(-1)?.meta?.unsolicited === true));

// What the company is shown about people
const kimShown = { name: "Kim", profile: "https://p.test/in/kim", told: "공개 프로필을 예시로 보여 줌, 연락 전" };
r = await call("searches/acme", "send", { text: "이런 분인가요?", people: [{ ...kimShown, purpose: "calibration" }], for_team: "방향 맞추기" });
expect("an example profile can be shown before anyone is contacted", !r.error && (await store.ledgerOfSearch("acme")).at(-1)?.kind === "calibration");
r = await call("searches/acme", "send", { text: "만나 보세요", people: [{ ...kimShown, purpose: "recommendation" }], for_team: "소개" });
expect("a recommendation needs a forecast", r.error && /forecast/.test(r.text));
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
r = await call("people/kim", "send", { text: "hi", for_team: "첫 연락" });
expect("first email to a person needs a subject", r.error && /subject/.test(r.text));
r = await call("people/kim", "send", { text: "hi", subject: "A role at Acme" });
expect("the first mail to someone needs a line for the team", r.error && /for_team/.test(r.text));
r = await call("people/kim", "send", { text: "hi", subject: "A role at Acme", for_team: "김 님 첫 연락" });
expect("person email goes to their address only", !r.error && sentTo(-1)?.to?.join() === "kim@mail.test");
{
  const view = await openView(store, "people/kim", clock.now());
  const input = await wakeMessage(store, view, [], clock.now());
  closeView(view);
  expect("their Harper sees that the company was shown their profile", /What the company knows of this person: .*shown as an example/.test(input));
}
await ingest(h, "people/kim", "person", "Kim", "관심 있습니다");
r = await call("searches/acme", "send", { text: "김 님이 관심 있답니다", people: [{ ...kimShown, purpose: "recommendation", forecast: "높음" }], for_team: "소개" });
expect("someone who answered is not named to the company without their word", r.error && /no record that they agreed/.test(r.text));

// Consent and introductions
const before = toOutside().length;
r = await call("searches/acme", "introduce", { person: "people/kim", text: "intro", subject: "Intro", for_team: "소개", forecast: "높음" });
expect("introduce refused with no consent", r.error && toOutside().length === before);
await call("people/kim", "record_consent", { search: "acme", agreed: "pass my condition on, no name", name_may_be_shared: false });
r = await call("searches/acme", "introduce", { person: "people/kim", text: "intro", subject: "Intro", for_team: "소개", forecast: "높음" });
expect("introduce refused when consent excludes the name", r.error && toOutside().length === before);
r = await call("people/kim", "record_consent", { search: "nope", agreed: "x", name_may_be_shared: true });
expect("consent for a search that never asked is refused", r.error);
await call("people/kim", "record_consent", { search: "acme", agreed: "name and interest", name_may_be_shared: true });
r = await call("searches/other", "introduce", { person: "people/kim", text: "intro", subject: "Intro", for_team: "소개", forecast: "높음" });
expect("consent given to one search does not open another", r.error && toOutside().length === before);
r = await call("searches/acme", "introduce", { person: "people/kim", text: "intro", subject: "Intro", for_team: "소개" });
expect("introducing someone never recommended needs a forecast", r.error && /forecast/.test(r.text) && toOutside().length === before);
r = await call("searches/acme", "introduce", { person: "people/kim", text: "intro", subject: "Intro", for_team: "소개", forecast: "높음" });
const intro = sentTo(-1);
expect("introduce sent once the name is cleared, to both sides", !r.error && toOutside().length === before + 1 && intro?.introFor === "people/kim" && intro.to?.includes("kim@mail.test") === true && intro.to.includes("f@acme.test"));
expect("the introduction is on record as how the company learned of them", (await store.ledgerOfPerson((await store.person("kim"))!)).at(-1)?.kind === "recommendation" && (await store.ledgerOfPerson((await store.person("kim"))!)).at(-1)?.forecast === "높음");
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
r = await call("searches/acme", "ask_team", { decide: "통화", read: "x", give_back: "메모", suggestion: "통화", by: "내일" });
expect("asking the team is never held", !r.error && dispatched.at(-1)?.party === "team");
await db.query("update public.headhunter_messages set delivery = 'queued', meta = meta || '{\"releasedBy\":\"teammate\"}' where id = $1", [held!.id]);
await flushOutbox(store, world, clock);
expect("a released message goes out on the next pass", dispatched.some((m) => m.id === held!.id) && (await store.message(held!.id))?.delivery === "sent");
expect("the desk learns of the release without being woken", (await store.pendingFor("searches/acme")).some((e) => e.quiet && /released/.test(e.text)));
r = await call("searches/acme", "send", { text: "first try" });
r = await call("searches/acme", "send", { text: "better", replaces_held: true });
expect("a rewritten message takes the place of the waiting one", (await store.messagesByDelivery("held")).map((m) => m.text).join() === "better" && (await store.messagesByDelivery("discarded")).some((m) => m.text === "first try"));
world.holdsOutbound = false;

// What came of it
r = await call("searches/acme", "record_outcome", { name: "Kim", profile: "https://p.test/in/kim", what: "wants_to_meet", why: "맞음", for_team: "만나고 싶어 함" });
expect("an outcome is recorded with the person it is about", !r.error && (await store.ledgerOfSearch("acme")).at(-1)?.person === "kim");

// Everyone looked at is kept once and found again from another company's search
await call("searches/acme", "save_people", { people: [{ name: "Choi", profile: "https://kr.linkedin.com/in/choi/", assessment: "배포 경험이 강함", evidence: "파지 정책을 200셀에 배포" }] });
await call("searches/other", "save_people", { people: [{ name: "Choi", profile: "https://www.linkedin.com/in/choi", assessment: "배포는 강하지만 논문은 둘 다 2저자", evidence: "논문 2편" }] });
r = await call("searches/other", "known_people", { words: ["파지", "grasping"] });
expect("one file per person, found by what was written earlier", /200셀/.test(r.text) && /논문 2편/.test(r.text) && (await store.filesUnder("pool/")).length === 1);
expect("the newest assessment is the one kept", /2저자/.test(r.text) && !/배포 경험이 강함/.test(r.text));

// What Harper learns by talking reaches later searches; the person's own answer stays inside
await call("people/kim", "save_assessment", { assessment: "학습은 외부 연구실이 했고 본인은 통합을 맡음. 스타트업 속도에 맞음", evidence: "대화" });
await store.writeFile("people/kim/MATCHING.md", "휴머노이드 팀 리드 자리", clock.now().toISOString());
r = await call("searches/other", "known_people", { words: ["휴머노이드"] });
expect("someone is found by what they would want, with Harper's assessment", /통합을 맡음/.test(r.text) && /휴머노이드/.test(r.text) && /people\/kim/.test(r.text));
r = await call("people/kim", "record_answer", { search: "searches/acme", what: "wants_in", why: "문제가 마음에 듦" });
expect("a person's yes is recorded, with what the company said", !r.error && /wants to meet them/.test(r.text));
r = await call("people/kim", "record_answer", { search: "zzz", what: "wants_in", why: "x" });
expect("an answer about a search that never asked is refused", r.error);
let yes = await store.connectionCounts();
expect("both sides' yes are counted, neither met nor lost yet", yes.company_yes === 1 && yes.person_yes === 1 && yes.person_yes_met === 0 && yes.company_yes_lost === 0);
await call("people/kim", "record_answer", { search: "acme", what: "turned_down", why: "가족 사정" });
yes = await store.connectionCounts();
expect("a person who backs out counts against the company's yes, not against their own", yes.company_yes_lost === 1 && yes.person_changed_mind === 1 && yes.person_yes_passed === 0);
const acmeView = await openView(store, "searches/acme", clock.now());
const acmeWake = await wakeMessage(store, acmeView, [], clock.now());
closeView(acmeView);
expect("a search sees whom the company still wants to meet and who was approached since", /Kim, since [^\n]*not met\. New people approached since:/.test(acmeWake));
const kimView = await openView(store, "people/kim", clock.now());
const kimWake = await wakeMessage(store, kimView, [], clock.now());
closeView(kimView);
expect("their own answer is not listed as something the company knows", !/What the company knows of this person:[^\n]*가족 사정/.test(kimWake) && /Their answer, as recorded:[^\n]*가족 사정/.test(kimWake));
expect("a person's Harper sees how likely the company's yes is, without names", /How the company has answered about people in this search so far: wanted to meet 1, passed on 0/.test(kimWake));

// The weekly review
await store.startWake({ id: "w0", desk: "searches/acme", at: clock.now().toISOString(), model: "t", system: "h", systemText: "s", events: [], prompt: "", runner: "t" });
await store.finishWake({ id: "w0", desk: "searches/acme", at: clock.now().toISOString(), steps: [], conclusion: "첫 깨우기", ended: "success", turns: 1, costUsd: 0 });
await ensureReview(h);
await ensureReview(h);
const reviews = await store.pendingFor(REVIEW_DESK);
expect("the review is set once, for Monday 10:00 in Seoul", reviews.length === 1 && reviews[0].at === "2026-12-21T01:00:00.000Z");
{
  const view = await openView(store, REVIEW_DESK, clock.now());
  const input = await wakeMessage(store, view, reviews, clock.now());
  closeView(view);
  expect("the review is shown what came of each person and what is stalled", /Companies that wanted to meet someone: 1,/.test(input) && /People who wanted to meet a company: 1\./.test(input) && /이 일을 맡긴 사람/.test(systemPrompt("review")) && /shown as an example/.test(input) && /Replied: 1/.test(input));
}

// A channel that fails
failNext = true;
r = await call("searches/acme", "send", { text: "will fail" });
expect("a failed send is reported to the desk and recorded", r.error && /mailbox full/.test(r.text) && (await store.messagesByDelivery("failed")).length === 1);

// Opting out
await call("people/kim", "stop_contact", { reason: "asked to stop" });
const n = dispatched.length;
expect("after stop: send refused", (await call("people/kim", "send", { text: "one more thing" })).error);
expect("after stop: introduce refused", (await call("searches/acme", "introduce", { person: "people/kim", text: "x", subject: "x", for_team: "x", forecast: "x" })).error);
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
