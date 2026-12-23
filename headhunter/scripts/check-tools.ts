// The boundaries the tools enforce, exercised directly on an embedded database: no model
// involved.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Clock } from "../src/clock.js";
import { config } from "../src/config.js";
import { addressesIn } from "../src/data.js";
import { openLocal } from "../src/db.js";
import { callReport, closeCall, confirmDoc, docsOf, enterCall, openDoc, saveDoc, shareDoc, withLinks } from "../../src/lib/headhunter/shared.js";
import { closeView, openView, saveView } from "../src/files.js";
import { closeCalls, dueByDesk, ensureReview, ingest, openSearch } from "../src/harness.js";
import { writableAddress } from "../src/live/contacts.js";
import { meetingInvite } from "../src/live/mail.js";
import { flushOutbox } from "../src/outbox.js";
import { systemPrompt, wakeMessage } from "../src/render.js";
import { type Message, normalizeRef, REVIEW_DESK, Store } from "../src/store.js";
import { toolList, type World } from "../src/tools.js";
import { LiveWorld } from "../src/worlds.js";
import { finish, loadWake, next } from "../src/session.js";
import { beginWake, endWake, type Harness } from "../src/wake.js";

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
let noRooms = false;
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
  checkAddress: async (email) => (/ac\.kr$/.test(email) ? null : "it belongs to the employer"),
  optedOut: async (emails) => (emails.includes("park@mail.test") ? { at: "2026-11-01T00:00:00.000Z", reason: "unsubscribed from Harper outreach mail" } : null),
  personRecords: async () => [],
  priorContact: async () => null,
  careerAccount: async () => null,
  openMeetRoom: async () => {
    if (noRooms) throw new Error("no Google account is set up to open Meet rooms");
    return "https://meet.google.com/abc-defg-hij";
  },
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

// An introduction that carries a time the two settled
const timersOf = async (desk: string) => (await store.pendingFor(desk as never)).filter((e) => e.kind === "timer" && /how it went/.test(e.text));
let mails = toOutside().length;
r = await call("searches/acme", "introduce", { person: "people/kim", text: "12/29 20시에 뵙겠습니다.", subject: "Intro", for_team: "소개", meeting_at: "2026-12-29 20:00" });
expect("a meeting time without a place for the link is refused", r.error && /\{meet\}/.test(r.text) && toOutside().length === mails);
r = await call("searches/acme", "introduce", { person: "people/kim", text: "여기서 뵙겠습니다: {meet}", subject: "Intro", for_team: "소개" });
expect("a place for the link without a meeting time is refused", r.error && toOutside().length === mails);
noRooms = true;
r = await call("searches/acme", "introduce", { person: "people/kim", text: "여기서 뵙겠습니다: {meet}", subject: "Intro", for_team: "소개", meeting_at: "2026-12-29 20:00" });
expect("when no room can be opened nothing is sent and nobody is woken later", r.error && /reached either/.test(r.text) && toOutside().length === mails && (await timersOf("people/kim")).length === 0);
noRooms = false;
r = await call("searches/acme", "introduce", { person: "people/kim", text: "12/29(화) 20시, 40분: {meet}", subject: "Intro", for_team: "소개", meeting_at: "2026-12-29 20:00", meeting_minutes: 40 });
const withRoom = sentTo(-1);
expect("an introduction with a settled time carries the room's link", !r.error && toOutside().length === mails + 1 && withRoom?.text === "12/29(화) 20시, 40분: https://meet.google.com/abc-defg-hij" && /abc-defg-hij/.test(r.text));
// The mail itself carries the calendar entry: Harper's account opens rooms and writes to nobody's calendar.
const ics = meetingInvite({ id: withRoom!.id, to: withRoom!.to ?? [], subject: withRoom!.subject ?? "", meeting: withRoom!.meta!.meeting }, new Date("2026-12-23T00:00:00Z"));
expect("the mail of a settled talk has a calendar entry for every recipient, at that time and that room",
  /DTSTART:20261229T110000Z/.test(ics) && /DTEND:20261229T114000Z/.test(ics) && /LOCATION:https:\/\/meet\.google\.com\/abc-defg-hij/.test(ics)
  && (withRoom!.to ?? []).length === 2 && (withRoom!.to ?? []).every((email) => ics.includes(`mailto:${email}`)));
const after = new Date("2026-12-29T21:10:00+09:00").toISOString();
expect("both desks are woken half an hour after the talk should end", (await timersOf("people/kim")).some((e) => e.at === after) && (await timersOf("searches/acme")).some((e) => e.at === after));
for (const desk of ["people/kim", "searches/acme"]) await store.finish((await timersOf(desk)).map((e) => e.id), "w0");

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
r = await call("searches/acme", "take_back", { person: "people/nobody", why: "x" });
expect("a search can't take back what another search's person would get", r.error);
r = await call("people/kim", "send", { text: "not yet, please" });
const kimHeld = (await store.messagesByDelivery("held")).find((m) => m.desk === "people/kim");
r = await call("searches/acme", "take_back", { person: "people/kim", why: "the company asked to wait" });
expect("a search takes back a message one of its people has not got yet", !r.error && !!kimHeld && (await store.message(kimHeld.id))?.delivery === "discarded");
expect("their Harper learns why without being woken", (await store.pendingFor("people/kim")).some((e) => e.quiet && /asked to wait/.test(e.text)));
r = await call("searches/acme", "take_back", { person: "people/kim", why: "x" });
expect("nothing waiting, nothing taken back", r.error);
// What changed while a message waited for the team is checked again when it is released.
r = await call("people/kim", "send", { text: "one more thing" });
const late = (await store.messagesByDelivery("held")).find((m) => m.desk === "people/kim");
await store.updatePerson("kim", { suppressed: { at: clock.now().toISOString(), reason: "unsubscribed" } });
await db.query("update public.headhunter_messages set delivery = 'queued', meta = meta || '{\"releasedBy\":\"teammate\"}' where id = $1", [late!.id]);
const sentThen = dispatched.length;
await flushOutbox(store, world, clock);
expect("a message released after its person asked to stop is not sent", dispatched.length === sentThen && /^Not sent: since it was written/.test((await store.message(late!.id))?.deliveryDetail ?? ""));
expect("and the desk is woken to hear it", (await store.pendingFor("people/kim")).some((e) => !e.quiet && /released and/.test(e.text)));
await db.query("update public.headhunter_people set suppressed_at = null, suppressed_reason = null where id = 'kim'");
world.holdsOutbound = false;

// What came of it
r = await call("searches/acme", "record_outcome", { name: "Kim", profile: "https://p.test/in/kim", what: "wants_to_meet", why: "맞음", for_team: "만나고 싶어 함" });
expect("an outcome is recorded with the person it is about", !r.error && (await store.ledgerOfSearch("acme")).at(-1)?.person === "kim");

// Everyone Harper read about is a file in pool/, written as Harper likes, read by every search
const writeAs = async (desk: string, rel: string, body: string) => {
  const view = await openView(store, desk, clock.now());
  try {
    fs.mkdirSync(path.dirname(path.join(view.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(view.root, rel), body);
    return await saveView(store, view, clock.now().toISOString(), "w0");
  } finally {
    closeView(view);
  }
};
const seenAt = async (desk: string, rel: string) => {
  const view = await openView(store, desk, clock.now());
  try {
    const file = path.join(view.root, rel);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  } finally {
    closeView(view);
  }
};
let saved = await writeAs("searches/acme", "pool/choi.md", "# Choi\n\nhttps://kr.linkedin.com/in/choi/\n\n파지 정책을 200셀에 배포했다. 같은 팀 https://www.linkedin.com/in/park 과 함께. 배포 경험이 강함.\n");
expect("a search writes a person's file as it likes", saved.saved.includes("pool/choi.md") && !saved.notes.length);
expect("another company's search finds it in its folder", /200셀/.test((await seenAt("searches/other", "pool/choi.md")) ?? ""));
r = await call("searches/other", "known_people", { words: ["파지", "grasping"] });
expect("and by what was written in it", /200셀/.test(r.text));
expect("one person, one file, whichever of their pages leads there", (await store.poolFileFor("Choi", ["https://www.linkedin.com/in/choi"])).path === "pool/choi.md");
expect("a colleague named further down is not taken for the person", !(await store.poolFileFor("Park", ["https://www.linkedin.com/in/park"])).body);
await writeAs("searches/acme", "pool/yoon.md", "# 윤보행\n\nProfile: https://lab.test.ac.kr/members#yoon\nAlso: https://openalex.org/A1\n- LinkedIn: https://www.linkedin.com/in/yoon\n\n## 판단\n보행 제어 1저자 둘\n");
await writeAs("searches/other", "pool/chanyoung-yoon.md", "# Chanyoung Yoon (윤찬영)\n\nhttps://openalex.org/A7 https://lab.test.ac.kr/alumni\n\n계단 논문 1저자, 실기 확인\n");
expect("a lab's page shared by others leads to the one with the name", (await store.poolFileFor("윤보행", ["https://lab.test.ac.kr/members"])).path === "pool/yoon.md" && !(await store.poolFileFor("최태훈", ["https://lab.test.ac.kr/members"])).body);

// One person, one file: a second one is not kept, whichever of their pages it carries
saved = await writeAs("searches/other", "pool/choi-again.md", "# 최 (Choi)\n\nhttps://www.linkedin.com/in/CHOI?utm=x\n\n다른 건에서 본 것\n");
expect("a second file for the same person is turned back to the first", !saved.saved.length && /pool\/choi\.md is already about/.test(saved.notes.join()) && !(await store.readFile("pool/choi-again.md")));
saved = await writeAs("searches/other", "pool/other-yoon.md", "# 윤보행\n\nhttps://lab.test.ac.kr/members\n\n같은 사람\n");
expect("also by a shared page with the same name", /pool\/yoon\.md is already/.test(saved.notes.join()));
saved = await writeAs("searches/other", "pool/other-kim.md", "# 김다른\n\nhttps://lab.test.ac.kr/members\n\n같은 연구실의 다른 사람\n");
expect("but a labmate on that page has their own", saved.saved.join() === "pool/other-kim.md");
saved = await writeAs("searches/other", "pool/nameless.md", "# 누구\n\n페이지를 모른다\n");
expect("a file nobody could find again by page is kept and said", saved.saved.length === 1 && /no page or id/.test(saved.notes.join()));
for (const [a, b] of [["https://www.linkedin.com/in/%EA%B9%80-1a/", "linkedin.com/in/김-1a"], ["https://scholar.google.com/citations?hl=ko&user=AbC-1", "https://scholar.google.co.kr/citations?user=AbC-1&hl=en"], ["https://kr.linkedin.com/in/x/details/experience/", "https://linkedin.com/in/X?trk=1"]]) expect(`one page however it is written: ${a}`, normalizeRef(a) === normalizeRef(b));

// Two wakes in the same file: the later one is told, and nothing is lost
{
  const [a, b] = [await openView(store, "searches/acme", clock.now()), await openView(store, "searches/other", clock.now())];
  const at = clock.now().toISOString();
  const file = (v: typeof a) => path.join(v.root, "pool/choi.md");
  const first = fs.readFileSync(file(a), "utf8");
  fs.writeFileSync(file(a), `${first}\nacme에서 알게 된 것\n`);
  fs.writeFileSync(file(b), `${first}\nother에서 알게 된 것\n`);
  await saveView(store, a, at, "w1");
  let second = await saveView(store, b, at, "w2");
  expect("a file another wake changed is not written over", !second.saved.length && /another wake changed it/.test(second.notes.join()) && /acme에서/.test((await store.readFile("pool/choi.md"))!));
  expect("and the other text is there to bring together", /acme에서/.test(fs.readFileSync(path.join(b.root, ".changed/pool/choi.md"), "utf8")));
  fs.writeFileSync(file(b), `${first}\nacme에서 알게 된 것\nother에서 알게 된 것\n`);
  second = await saveView(store, b, at, "w2");
  expect("brought together, it is saved", second.saved.join() === "pool/choi.md" && !second.notes.length && /acme에서[\s\S]*other에서/.test((await store.readFile("pool/choi.md"))!));
  fs.rmSync(file(a));
  second = await saveView(store, a, at, "w1");
  expect("a file changed since is not removed either", !second.saved.length && Boolean(await store.readFile("pool/choi.md")) && fs.existsSync(file(a)));
  closeView(a);
  closeView(b);
}
await store.writeFile("library/labs/walk.md", "# 보행 연구실\n- 서자석, 자석발 접촉 추정, 2023 졸업", clock.now().toISOString());
r = await call("searches/other", "known_people", { words: ["자석발"] });
expect("a name in a lab's list is found by another company's search", /서자석/.test(r.text));

// Where people stand on a search's criteria: kept, read back, and never mixed up between people
const started = clock.now();
const place = (criterion: string, ...people: Record<string, unknown>[]) => call("searches/other", "score_people", { placings: [{ criterion, people: people.map((p) => ({ reason: "이유", basis: "명단", ...p })) }] });
const criteria = (text: string) => store.writeFile("searches/other/CRITERIA.md", text, clock.now().toISOString());
const viewOf = async (desk: string) => {
  const view = await openView(store, desk, clock.now());
  const dir = path.join(view.root, desk, "scores");
  const files = Object.fromEntries((fs.existsSync(dir) ? fs.readdirSync(dir) : []).map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]));
  const shown = await wakeMessage(store, view, [], clock.now());
  closeView(view);
  return { files, shown };
};
r = await place("실기", { name: "윤보행", profile: "https://lab.test.ac.kr/members", score: 6 });
expect("nobody is placed on a criterion the search hasn't written down", r.error && !(await store.placings("other")).length);
await criteria("# 기준\n\n## 실기\n로봇을 실물에서 얼마나 돌려 봤나. 2 시뮬레이션만, 8 남의 현장.\n\n### 원하는 정도\n많을수록 좋다\n\n## 연차\n일한 햇수. 2 졸업 전, 8 십 년.\n\n### 원하는 정도\n5~6\n");
r = await place("실기", { name: "윤보행", profile: "https://lab.test.ac.kr/members", score: 6 }, { name: "윤찬영", profile: "https://lab.test.ac.kr/alumni", score: null, reason: "영상이 없음" }, { name: "최태훈", profile: "https://lab.test.ac.kr/alumni", score: 2 });
expect("people are placed, and what can't be told is not a low score", !r.error && /실기: 5–6: 1, 1–2: 1; can't tell: 1/.test(r.text));
r = await place("연차", { name: "윤보행", profile: "https://www.linkedin.com/in/yoon", score: 3 }, { name: "최태훈", score: 4 });
expect("another page of theirs, or their name alone, is the same person", !r.error && new Set((await store.placings("other")).map((p) => p.ref)).size === 3);
r = await place("연차", { name: "박처음", score: 4 });
expect("someone new needs a page", r.error && /박처음/.test(r.text));
clock.set(new Date(clock.now().getTime() + 60_000));
await call("searches/other", "record_outcome", { name: "윤보행", profile: "https://openalex.org/A1", what: "example_liked", why: "직접 돌려 봐서", for_team: "좋아함" });
clock.set(new Date(clock.now().getTime() + 60_000));
r = await place("실기", { name: "윤보행", score: 9, reason: "현장 영상 확인" });
expect("a change from the earlier placing is said", /윤보행, 실기: 6 → 9/.test(r.text));
await criteria((await store.readFile("searches/other/CRITERIA.md"))!.replace("많을수록 좋다", "이제는 중간이면 된다").replace("일한 햇수.", "로봇 일을 한 햇수.").replace("## 연차", "### 눈금이 되는 사람\n9 윤보행\n\n## 연차"));
let seen = await viewOf("searches/other");
expect("the company's answer stands beside where they were placed before it", /liked this example[^\n]*직접 돌려 봐서\n  Placed by then: 실기 6, 연차 3\./.test(seen.shown));
expect("a changed wish leaves placings as they are; a reworded scale marks them", !/reworded/.test(seen.files["1-실기.md"]) && /reworded/.test(seen.files["2-연차.md"]));
expect("each criterion shows who is not on it yet, and the earlier placing", /Not placed on this yet\n\n- 윤찬영/.test(seen.files["2-연차.md"]) && /Earlier: 6 on/.test(seen.files["1-실기.md"]));
expect("no total and no order by number", (() => { const names = [...seen.files["people.md"].matchAll(/^## (.+)$/gm)].map((m) => m[1]); return names.join() === [...names].sort((a, b) => a.localeCompare(b, "ko")).join() && !/total|sum|average/i.test(seen.files["people.md"]); })());
await criteria("## 실기\n로봇을 실물에서 얼마나 돌려 봤나. 2 시뮬레이션만, 8 남의 현장.\n");
seen = await viewOf("searches/other");
expect("a dropped criterion keeps what was placed on it", /no longer in CRITERIA/.test(seen.files["dropped-연차.md"]));
expect("another company's search sees none of it", !Object.keys((await viewOf("searches/acme")).files).length && !(await call("people/kim", "score_people", { placings: [] })).text.includes("Noted"));
clock.set(started);

// An address they published themselves, when there is no other
const ask = { name: "Seo", profile: "https://lab.test.ac.kr/members#seo", ask: "보행 제어" };
r = await call("searches/acme", "open_conversation", { ...ask, address: { email: "seo@corp.test", page: "https://corp.test" } });
expect("an address the page check turns down opens nothing", r.error && !(await store.findPerson(ask.profile, ask.name)));
r = await call("searches/acme", "open_conversation", { ...ask, address: { email: "seo@lab.test.ac.kr", page: "https://lab.test.ac.kr/members" } });
expect("one that holds opens the conversation", !r.error && (await store.findPerson(ask.profile, ask.name))?.emails[0] === "seo@lab.test.ac.kr");

// What Harper learns by talking reaches later searches; the person's own answer stays inside
const kimFile = (await store.poolFileOf((await store.person("kim"))!)).path;
saved = await writeAs("people/kim", kimFile, "# Kim\n\nhttps://p.test/in/kim\n\n학습은 외부 연구실이 했고 본인은 통합을 맡음. 스타트업 속도에 맞음\n");
expect("a person's desk writes that person's file", saved.saved.includes(kimFile));
expect("and no one else's", !(await writeAs("people/kim", "pool/choi.md", "# x\n")).saved.length && /200셀/.test((await store.readFile("pool/choi.md")) ?? ""));
// Met again through another page that only their file names, they are the same person
saved = await writeAs("searches/acme", kimFile, "# Kim\n\nhttps://p.test/in/kim\nhttps://github.com/kimcodes\n\n통합을 맡음. 스타트업 속도에 맞음\n");
expect("a page only their file names leads to the same conversation", (await store.findPerson("https://github.com/kimcodes", "K. Codes"))?.id === "kim");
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
expect("the search sees the person's own answer beside the company's", /The company wants to meet them/.test(acmeWake) && /They said no to meeting: 가족 사정/.test(acmeWake));
expect("their own answer is not listed as something the company knows", !/What the company knows of this person:[^\n]*가족 사정/.test(kimWake) && /Their answer, as recorded:[^\n]*가족 사정/.test(kimWake));
expect("a person's Harper sees how likely the company's yes is, without names", /How the company has answered about the people Harper brought it in this search: wanted to meet 1, passed on 0/.test(kimWake));
expect("and not the brief or the conversation with the company", !/searches\/acme\/BRIEF\.md|searches\/acme\/thread\.md/.test(kimWake));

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
expect("a failed send is reported to the desk and recorded", r.error && /mailbox full/.test(r.text) && (await store.messagesByDelivery("failed")).filter((m) => m.text === "will fail").length === 1);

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
config.limits.newPeoplePerDay = 3; // one was opened above
r = await call("searches/acme", "open_conversation", { name: "Lee", profile: "https://p.test/in/lee", ask: "x" });
expect("second new person today is opened", !r.error);
r = await call("searches/acme", "open_conversation", { name: "Choi", profile: "https://p.test/in/choi", ask: "x" });
expect("daily limit on newly approached people", r.error && /daily limit/.test(r.text));

// Addresses: what the people data holds, and never an employer's
expect("people data: a JSON array, a bare address and a list are read; none and obfuscated give nothing",
  JSON.stringify(addressesIn('["A@Gmail.com","b@naver.com"]')) === '["a@gmail.com","b@naver.com"]' &&
  JSON.stringify(addressesIn("c@gmail.com")) === '["c@gmail.com"]' &&
  JSON.stringify(addressesIn("d@gmail.com, e@kaist.ac.kr")) === '["d@gmail.com","e@kaist.ac.kr"]' &&
  addressesIn("[]").length === 0 && addressesIn("kim [at] corp.com").length === 0);
expect("personal and university addresses are written to, an employer's is not", writableAddress("kim.dev@gmail.com") && writableAddress("kim@naver.com") &&
  writableAddress("kim@kaist.ac.kr") && writableAddress("kim@cs.stanford.edu") && !writableAddress("kim@corp-robotics.com") && !writableAddress("kim@fakeedu.com") && !writableAddress("kim_dev@gmail.com"));

// A school address on file gives way to one the person publishes now; a personal one doesn't
config.limits.newPeoplePerDay = 50;
book["https://p.test/in/han"] = "han@old.ac.kr";
book["https://p.test/in/seo"] = "seo@gmail.com";
for (const n of ["Han", "Seo"]) await call("searches/acme", "open_conversation", { name: n, profile: `https://p.test/in/${n.toLowerCase()}`, ask: "x", address: { email: `${n.toLowerCase()}@new.ac.kr`, page: "https://new.ac.kr/people" } });
expect("a published address replaces an old school one, not a personal one", (await store.findPerson("https://p.test/in/han", "Han"))!.emails[0] === "han@new.ac.kr" && (await store.findPerson("https://p.test/in/seo", "Seo"))!.emails[0] === "seo@gmail.com");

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
expect("the person desk is told where the address came from", !/people data/.test(leeBefore) && /their own address, not an employer's, from Harper's people data/.test(await leeInput()));

// Whether someone can be reached, and a lookup that failed is not an answer about them
r = await call("searches/acme", "can_reach", { people: [{ name: "Choi", profile: "https://p.test/in/choi" }, { name: "Nobody", profile: "https://p.test/in/none" }, { name: "Park", profile: "https://p.test/in/park" }] });
expect("can_reach tells who can be written to, without addresses", !r.error && /Choi: can be written to/.test(r.text) && /Nobody: no address found/.test(r.text) && /Park: asked not to be contacted/.test(r.text) && !/@/.test(r.text));
expect("can_reach opens nothing", !(await store.findPerson("https://p.test/in/choi", "Choi")));
await store.recordLookup({ ref: "https://www.linkedin.com/in/yoo-test", name: "Yoo", source: "treg", found: false, costUsd: 0.04, detail: { status: 200, verdict: "valid", refused: "the address does not look like this person's" }, at: clock.now().toISOString() });
r = await call("searches/acme", "can_reach", { people: [{ name: "Yoo", profile: "https://www.linkedin.com/in/yoo-test" }] });
expect("can_reach says an address was found but not used, without showing it", /Yoo: no address of theirs found: the address service gave one, but the address does not look like this person's/.test(r.text) && !/@/.test(r.text));
const { lookupContact: find } = await import("../src/live/contacts.js");
const [realFetch, realKey, realDb] = [globalThis.fetch, process.env.TREG_API_KEY, process.env.DATABASE_URL];
delete process.env.DATABASE_URL;
let [answers, calls] = [[401, {}] as [number, unknown], 0];
globalThis.fetch = (async () => (calls++, new Response(JSON.stringify(answers[1]), { status: answers[0] }))) as typeof fetch;
const seek = () => find("Ada Byron", "https://www.linkedin.com/in/ada-byron", store, clock.now()).then((e) => e.join(), (error: Error) => `down: ${error.message}`);
process.env.TREG_API_KEY = "off";
expect("a switched-off lookup asks no one", /switched off/.test(await seek()) && calls === 0);
process.env.TREG_API_KEY = "k";
expect("a refused lookup is not 'no address', and is asked again", /refused \(401\)/.test(await seek()) && /refused/.test(await seek()) && calls === 2 && (await store.lookupsRefused(new Date(0))) === 2);
answers = [200, { output: {} }];
expect("an empty answer is kept and not asked again", (await seek()) === "" && (await seek()) === "" && calls === 3);
globalThis.fetch = realFetch;
realKey === undefined ? delete process.env.TREG_API_KEY : (process.env.TREG_API_KEY = realKey);
if (realDb) process.env.DATABASE_URL = realDb;

// Review mode: the team hears that something waits for them
const heldFor: string[] = [];
world.holdsOutbound = true;
world.held = async (m) => void heldFor.push(m.id);
r = await call("searches/acme", "send", { text: "held one" });
expect("a held message is not sent and the team is told", r.error === false && /Held/.test(r.text) && heldFor.length === 1);
world.held = async () => {
  throw new Error("no Slack channel is set for the team");
};
r = await call("searches/acme", "send", { text: "held two", replaces_held: true });
expect("when the team could not be told of it, the desk hears so", r.error === false && /Nobody on the team was told of it/.test(r.text));
world.held = async (m) => void heldFor.push(m.id);
const teamChannel = process.env.HEADHUNTER_TEAM_SLACK_CHANNEL;
delete process.env.HEADHUNTER_TEAM_SLACK_CHANNEL;
const unposted = await new LiveWorld(store, "hold").dispatch({ id: "x", desk: "searches/acme", party: "team", text: "q", meta: {} } as unknown as Message);
if (teamChannel !== undefined) process.env.HEADHUNTER_TEAM_SLACK_CHANNEL = teamChannel;
expect("a question for the team that Slack never took is not recorded as sent", unposted.delivery === "failed" && /nobody on the team was told/.test(unposted.detail ?? ""));
book["https://p.test/in/moon"] = "moon@mail.test";
const newcomer = { name: "Moon", profile: "https://p.test/in/moon", ask: "x" };
await call("searches/acme", "open_conversation", newcomer);
await call("people/moon", "send", { text: "first mail", subject: "x", for_team: "x" });
await call("searches/acme", "take_back", { person: "people/moon", why: "wait" });
r = await call("searches/acme", "open_conversation", newcomer);
expect("a message that never went out is not called contact", !r.error && /Nothing Harper wrote has reached them/.test(r.text) && (await store.messages("people/moon")).some((m) => m.delivery === "discarded"));
world.holdsOutbound = false;

// A document they can edit
const later = (minutes: number) => clock.set(new Date(clock.now().getTime() + minutes * 60_000));
const pendingOn = async (desk: string, kind: string) => (await store.pendingFor(desk)).filter((e) => e.kind === kind);
const wakeOn = (desk: string) => store.pendingFor(desk).then((events) => beginWake({ ...h, world } as unknown as Harness, desk, events, "check", (id) => path.join(ws, id)));
const endOn = (w: Awaited<ReturnType<typeof wakeOn>>) => endWake(h as unknown as Harness, w, { steps: [], final: "" });
for (const e of await store.pendingFor("searches/acme")) await store.finish([e.id], "w0");
r = await call("searches/acme", "write_document", { title: "찾는 분", text: "# 찾는 분\n\n- 로봇 제어 5년 이상\n- 주 5일 출근" });
const [doc] = await docsOf(store.query, "searches/acme");
expect("a document is written and its link named", !r.error && r.text.includes(`{doc:${doc.id}}`));
expect("another desk's document cannot be linked", (await call("people/kim", "send", { text: `{doc:${doc.id}}` })).error && (await call(`people/${lee.id}`, "send", { text: `{doc:${doc.id}}`, subject: "x", for_team: "x" })).error);
expect("a link to one side never goes into an introduction", /belongs to one side/.test((await call("searches/acme", "introduce", { person: "people/kim", text: `{doc:${doc.id}}`, subject: "x", for_team: "x" })).text));
expect("the address appears only on the way out", (await withLinks(store.query, "searches/acme", `보세요: {doc:${doc.id}}`, "https://site.test/")) === `보세요: https://site.test/doc/${doc.link_key}`);
const opened = (key: string, browser: string, confirm: string | null = null) => store.inTx((q) => openDoc(q, key, browser, confirm, clock.now()));
expect("the first browser has the document", (await opened(doc.link_key, "laptop"))?.access === "owner" && (await opened(doc.link_key, "laptop"))?.access === "owner");
const other = await opened(doc.link_key, "stranger");
expect("another browser has to confirm by mail", other?.access === "confirm");
const token = await confirmDoc(store.query, other!.doc, clock.now());
const [asked] = await docsOf(store.query, "searches/acme");
expect("a second confirmation is not mailed at once", Boolean(token) && (await confirmDoc(store.query, asked, clock.now())) === null);
expect("a wrong confirmation opens nothing, the right one does", (await opened(doc.link_key, "phone", "nope"))?.access === "confirm" && (await opened(doc.link_key, "phone", token))?.access === "owner");
expect("the wider link is closed until they open it", (await opened(doc.share_key, "x")) === null);
await shareDoc(store.query, doc.id, true);
expect("then it opens for anyone", (await opened(doc.share_key, "x"))?.access === "shared");
const closedAgain = await shareDoc(store.query, doc.id, false);
expect("closing it kills the link that went around", (await opened(doc.share_key, "x")) === null && closedAgain.share_key !== doc.share_key);

const edit = (version: number, body: string) => store.inTx((q) => saveDoc(q, doc.id, { body, version, shared: false }, clock.now()));
await edit(1, "# 찾는 분\n\n* 로봇 제어 5년 이상\n* 주 3일 출근");
later(3);
await edit(2, "# 찾는 분\n\n* 로봇 제어 3년 이상\n* 주 3일 출근");
let waits = await pendingOn("searches/acme", "document");
expect("saving twice leaves one wake, five minutes after the last", waits.length === 1 && new Date(waits[0].at).getTime() === clock.now().getTime() + 5 * 60_000);
expect("saving over someone else's version is refused", (await edit(1, "x"))?.saved === false);
expect("saving nothing new wakes nobody", (await edit(3, "# 찾는 분\n\n* 로봇 제어 3년 이상\n* 주 3일 출근"))?.doc.version === 3);
r = await call("searches/acme", "write_document", { title: "찾는 분", text: "mine", document: doc.id, version: 1 });
expect("Harper cannot write over an edit it has not read", r.error && /주 3일 출근/.test(r.text));
expect("not due before five minutes", !dueByDesk(await store.pending(), clock.now()).has("searches/acme"));
later(5);
expect("due after", dueByDesk(await store.pending(), clock.now()).has("searches/acme"));
let w = await wakeOn("searches/acme");
expect("a wake that isn't under review says nothing of one", !/waits for the Harper team to read/.test(w.prompt));
expect("under review the wake says so at the start", /waits for the Harper team to read/.test(await wakeMessage(store, await openView(store, "searches/acme", clock.now(), path.join(ws, "reviewed")), [], clock.now(), "", [], true)));
expect("the wake shows what changed and nothing that didn't", /- - 로봇 제어 5년 이상/.test(w.prompt) && /\+ \* 로봇 제어 3년 이상/.test(w.prompt) && /\+ \* 주 3일 출근/.test(w.prompt) && !/- # 찾는 분/.test(w.prompt));
later(1);
await edit(3, "# 찾는 분\n\n* 로봇 제어 3년 이상\n* 주 2일 출근");
fs.writeFileSync(path.join(w.view.root, "searches/acme/docs", `${doc.id}.md`), "scribble");
await endOn(w);
waits = await pendingOn("searches/acme", "document");
expect("an edit made while Harper was at work wakes it again", waits.length === 1 && new Date(waits[0].at).getTime() === clock.now().getTime() + 5 * 60_000);
expect("the copy in the folder is only a copy", !(await store.filesUnder("searches/acme/")).some((f) => f.path.includes("/docs/")));
later(5);
w = await wakeOn("searches/acme");
expect("and then only the newer change is shown", /- \* 주 3일 출근/.test(w.prompt) && !/5년/.test(w.prompt.split("shared documents")[1].split("files in your folder")[0]));
await endOn(w);
expect("once read, nothing waits", (await pendingOn("searches/acme", "document")).length === 0);

// A call Harper holds
const plan = { with: "Founder", language: "Korean", goal: "learn why now", brief: "b", questions: "q", ending: "e", minutes: 20 };
noRooms = true;
expect("without a way to open rooms no call is offered", /cannot hold calls/.test((await call("searches/acme", "set_up_call", plan)).text));
noRooms = false;
const start = new Date(clock.now().getTime() + 24 * 3_600_000);
r = await call("searches/acme", "set_up_call", { ...plan, at: "+1d" });
const cid = r.text.match(/c\d+/)![0];
const row = async () => (await store.query("select * from public.headhunter_calls where id = $1", [cid]))[0];
const linkOf = (await row()).link_key as string;
let timers = (await pendingOn("searches/acme", "timer")).filter((e) => e.text.includes(cid));
expect("nobody coming is noticed fifteen minutes after the time", timers.length === 1 && new Date(timers[0].at).getTime() === start.getTime() + 15 * 60_000);
const enter = () => store.inTx((q) => enterCall(q, linkOf, clock.now()));
const first = await enter();
expect("pressing the link sends Harper in once", first?.state === "go" && (await enter())?.state === "there");
expect("and drops the no-show wake", !(await pendingOn("searches/acme", "timer")).some((e) => e.text.includes(cid)));
expect("a call under way is not rewritten or cancelled", (await call("searches/acme", "set_up_call", { ...plan, call: cid })).error && (await call("searches/acme", "cancel_call", { call: cid })).error);
const say = (from: number, ...turns: [("harper" | "them"), string][]) => store.inTx((q) => callReport(q, first!.call.room_key!, { from, turns: turns.map(([who, text]) => ({ who, text, at: clock.now().toISOString() })), live: true }, clock.now()));
await say(0, ["harper", "안녕하세요"], ["them", "네 안녕하세요"]);
await say(1, ["them", "네 안녕하세요"], ["harper", "지금 괜찮으세요?"]);
expect("a report sent twice does not repeat what was said", (await row()).transcript.length === 3);
later(2);
expect("a page that stopped reporting ends the call", (await closeCalls(h as unknown as Harness)).length === 1 && (await row()).end_reason === "connection_lost");
waits = await pendingOn("searches/acme", "call");
expect("a call that broke off wakes Harper five minutes later", waits.length === 1 && new Date(waits[0].at).getTime() === clock.now().getTime() + 5 * 60_000 && /지금 괜찮으세요/.test(waits[0].text));
const second = await enter();
expect("coming back before that goes on with the same call", second?.state === "go" && second.call.transcript.length === 3 && (await pendingOn("searches/acme", "call")).length === 0 && second.call.room_key !== first!.call.room_key);
expect("the old room is shut", (await say(0, ["them", "x"])) === null);
await store.inTx((q) => callReport(q, second!.call.room_key!, { from: 3, turns: [{ who: "them", text: "다시 왔어요", at: clock.now().toISOString() }], live: true }, clock.now()));
later(10);
await store.inTx((q) => closeCall(q, cid, "finished", clock.now()));
waits = await pendingOn("searches/acme", "call");
const heard = (await store.messages("searches/acme")).filter((m) => m.channel === "call");
expect("a finished call wakes Harper at once, with one record of all of it", waits.length === 1 && new Date(waits[0].at) <= clock.now() && heard.length === 1 && /지금 괜찮으세요[\s\S]*다시 왔어요/.test(heard[0].text) && heard[0].dir === "in");
expect("a finished call cannot be entered again", (await enter())?.state === "over");
w = await wakeOn("searches/acme");
expect("the wake says the call is over and what was said", /A call with Founder that is over/.test(w.prompt) && /다시 왔어요/.test(w.prompt) && new RegExp(`- ${cid} with Founder`).test(w.prompt));
await endOn(w);
r = await call("searches/acme", "set_up_call", plan);
const quiet = r.text.match(/c\d+/)![0];
const [q2] = await store.query("select link_key from public.headhunter_calls where id = $1", [quiet]);
const third = await store.inTx((q) => enterCall(q, q2.link_key, clock.now()));
await store.inTx((q) => callReport(q, third!.call.room_key!, { from: 0, turns: [{ who: "harper", text: "들리세요?", at: clock.now().toISOString() }], live: true }, clock.now()));
await store.inTx((q) => closeCall(q, quiet, "they_left", clock.now()));
expect("a call nobody spoke in leaves no message from them", (await store.messages("searches/acme")).filter((m) => m.channel === "call").length === 1 && /nobody spoke/.test((await pendingOn("searches/acme", "call"))[0].text));

// The session that works a person's desk keeps their file in pool/ too
{
  const live = { ...h, world, runner: "check:1" } as unknown as Harness;
  await store.enqueue({ desk: "people/kim", at: clock.now().toISOString(), kind: "note", from: "the Harper team", text: "x" }, clock.now().toISOString());
  let desk = "";
  for (let opened = await next(live, `check${process.pid}`, false); opened && desk !== "people/kim"; opened = desk === "people/kim" ? opened : await next(live, `check${process.pid}`, false)) {
    const s = loadWake(opened.match(/Wake id: (\S+)\./)![1]);
    desk = s.desk;
    if (desk === "people/kim") fs.appendFileSync(path.join(s.root, kimFile), "\n통화에서 들은 실력\n");
    await finish(live, s, "끝");
  }
  expect("what a session writes in a person's own file is kept when it finishes", desk === "people/kim" && /통화에서 들은 실력/.test((await store.readFile(kimFile))!));
}

await db.close();
fs.rmSync(ws, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : "\nall tool boundaries hold");
process.exit(failed ? 1 : 0);
