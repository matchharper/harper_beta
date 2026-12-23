/**
 * A full-time hire from the asker's conversation to the headhunter's desk and back, with the real code of both sides on
 * one embedded database: what the company wrote is what the desk is woken with, what the desk writes is what the asker's
 * Harper reads, and a member is known to the company only from the desk's recommendation.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import type { HarperToolContext } from "@/lib/career/harper/tools/registry";
import type { ConnectionRunPayload } from "./types";
import type { Wake } from "./requests";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

/** The harness is a package of its own, with its own types: read here as it runs. */
const harness = (file: string): Promise<any> => import(resolve(process.cwd(), "headhunter/src", file));

const MINA = "aaaaaaaa-0000-4000-a000-000000000001"; // hires for Acme
const JUN = "bbbbbbbb-0000-4000-a000-000000000002"; // a member with connections on
const SEO = "cccccccc-0000-4000-a000-000000000003"; // a member without
const CHAT = "22222222-2222-4222-8222-222222222222";
const JUN_PAGE = "https://www.linkedin.com/in/jun-infer/";
const MIN = 60_000;

async function setup() {
  const [tools, wakes, stores, local, requests, offloads, workspace, crossing, hiringDesk, deskDb, db, stored, files, render, headTools, clockModule] = await Promise.all([
    import("@/lib/career/harper/tools/connections"), import("@/lib/career/harper/connectionWakes"), import("./store"), import("./localStore"), import("./requests"),
    import("@/lib/career/workspace/offloads"), import("@/lib/career/workspace"), import("@/lib/career/harper/crossingNote"),
    import("./hiringDesk"), import("./deskDb"), harness("db.ts"), harness("store.ts"), harness("files.ts"), harness("render.ts"), harness("tools.ts"), harness("clock.ts"),
  ]);
  // The desk's database connection lives in deskDb.ts; syncing and taking from the desks in hiringDesk.ts.
  const desk = { ...hiringDesk, setDeskDb: deskDb.setDeskDb };
  const root = mkdtempSync(join(tmpdir(), "hiring-desk-"));
  const store = new local.LocalConnectionStore(join(root, "connections"));
  stores.setConnectionStore(store);
  for (const person of [MINA, JUN]) await stores.turnConnectionsOn(store, person);
  // Somewhere it is the middle of the day: what waits for contact hours comes at once, whenever this is run.
  const zone = (() => { const off = new Date().getUTCHours() - 13; return `Etc/GMT${off > 0 ? "+" : "-"}${Math.abs(off)}`; })();
  const message = (id: number, role: string, content: string, at: string) => ({ id, conversation_id: CHAT, user_id: MINA, role, content, created_at: at, message_type: "chat", payload: null });
  const at = (minutes: number) => new Date(Date.now() - 60 * MIN + minutes * MIN).toISOString();
  const admin = new FakeAdmin({
    talent_users: [
      { user_id: MINA, name: "Mina Han", email: "mina@acme.test", headline: "CEO at Acme", location: "Seoul", time_zone: zone, resume_links: [] },
      { user_id: JUN, name: "Jun Oh", email: "jun@mail.test", headline: "Inference engineer", location: "Seoul", time_zone: zone, resume_links: [JUN_PAGE] },
      { user_id: SEO, name: "Seo Lim", email: "seo@mail.test", headline: "Kernel engineer", location: "Seoul", time_zone: zone, resume_links: [] },
    ],
    talent_setting: [MINA, JUN, SEO].map(user_id => ({ user_id, profile_visibility: "open", engagement_types: [] })),
    talent_experiences: [
      { talent_id: MINA, role: "CEO", company_name: "Acme", start_date: "2024-01-01", end_date: null, description: "" },
      { talent_id: JUN, role: "Engineer", company_name: "Bolt", start_date: "2022-01-01", end_date: null, description: "KV cache work" },
    ],
    talent_educations: [],
    talent_conversations: [MINA, JUN].map(user_id => ({ id: user_id === MINA ? CHAT : `conversation-${user_id}`, user_id })),
    talent_agent_schedules: [],
    talent_messages: [
      message(1, "user", "요즘 이직 생각도 조금 있어요. 이건 저만의 얘기예요.", at(0)),
      message(2, "assistant", "네, 알고 있을게요.", at(1)),
      message(3, "user", "추론 엔진 할 사람 한 명 뽑고 싶어요.", at(2)),
      message(4, "assistant", "지금까지 만난 분들은 어떤 점이 아쉬우셨어요?", at(3)),
      message(5, "user", "논문은 좋은데 남이 쓴 커널을 안 읽어 본 분들이라 안 맞았어요.", at(4)),
      message(6, "user", "첫해 연봉 10%는 좋아요, 진행해 주세요.", at(5)),
      message(7, "assistant", "찾기 시작할게요.", at(6)),
    ],
  });
  const delivered: Array<{ wake: Wake; payload: ConnectionRunPayload }> = [];
  wakes.setWakeDelivery(async (_admin, wake, payload) => { delivered.push({ wake, payload }); });
  crossing.setCrossingNoteWriter(async ({ user }) => user.split("## The draft\n")[1]);

  const lite = await db.openLocal(join(root, "db"));
  desk.setDeskDb({ query: (text, params) => lite.query(text, params), tx: work => lite.tx((inside: any) => work((text, params) => inside.query(text, params))) });
  const desks = new stored.Store(lite);
  const clock = new clockModule.Clock();
  const mails: any[] = [];
  const book: Record<string, string> = { [JUN_PAGE]: "jun@mail.test", "https://github.com/seo-lim": "seo@mail.test" };
  const world = {
    holdsOutbound: false, dispatch: async (mail: any) => { mails.push(mail); return { delivery: "sent" }; }, lookupContact: async (_name: string, profile: string) => (book[profile] ? [book[profile]] : []),
    optedOut: async () => null, personRecords: async () => [], priorContact: async () => null, openMeetRoom: async () => "",
    careerAccount: async (emails: string[]) => (emails.includes("jun@mail.test") ? JUN : emails.includes("seo@mail.test") ? SEO : null), ownHarper: async (id: string) => id === JUN,
  };
  /** What the desk would be woken with once `minutes` have passed, and its folder; then its events are done. */
  const wake = async (name: string, minutes = 6) => {
    clock.set(new Date(Date.now() + minutes * MIN));
    const events = (await desks.pendingFor(name)).filter((event: any) => new Date(event.at) <= clock.now());
    if (!events.some((event: any) => !event.quiet)) return "";
    const view = await files.openView(desks, name, clock.now());
    const text = await render.wakeMessage(desks, view, events, clock.now());
    await lite.query("update public.headhunter_events set status = 'done' where id = any($1::text[])", [events.map((event: any) => event.id)]);
    files.closeView(view);
    return text as string;
  };
  const act = async (name: string, tool: string, args: Record<string, unknown>) => {
    const view = await files.openView(desks, name, clock.now());
    try {
      const found = headTools.toolList({ store: desks, view, desk: name, wakeId: "w0", clock, world }).find((item: any) => item.name === tool);
      if (!found) return `no tool ${tool}`;
      return (await found.handler(args)).content[0].text as string;
    } finally {
      files.closeView(view);
    }
  };
  const context = (userId: string, messageId: number) => ({
    admin: admin.asClient(), userId, conversationId: userId === MINA ? CHAT : `conversation-${userId}`, toolCallId: "call_1", userMessageId: messageId,
    harperChannel: messageId ? "web_chat" : "background", delegated: false, offloads: new offloads.OffloadStore("reply_1"), workspace: { scope: { connections: true } },
  }) as unknown as HarperToolContext;
  const call = async (name: string, input: Record<string, unknown>, who: HarperToolContext) =>
    await tools.CONNECTION_TOOLS.find(item => item.name === name)!.execute(input, who) as { ok: boolean; modelOutput: string };
  const session = (userId: string) => new workspace.WorkspaceSession({
    admin: admin.asClient(), userId, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] }, connections: true,
  }, { offloads: new offloads.OffloadStore("reply_1") });
  /** A file of hers written whole, as a turn of her conversation writes it. */
  const write = async (path: string, content: string, messageId: number) => {
    const receipt = await session(MINA).writeResult({ path, content }, { toolContext: context(MINA, messageId) } as never);
    assert.equal(receipt.ok, true, receipt.text);
  };
  const edit = async (path: string, old: string, put: string, messageId: number) => {
    const receipt = await session(MINA).editResult({ path, edits: [{ old, new: put }] }, { toolContext: context(MINA, messageId) } as never);
    assert.equal(receipt.ok, true, receipt.text);
  };
  const say = (id: number, role: string, content: string) => (admin as any).tables.talent_messages.push(message(id, role, content, new Date().toISOString()));
  const read = async (userId: string, path: string) => { const file: any = await session(userId).read({ path }); return typeof file === "string" ? file : JSON.stringify(file).replaceAll("\\n", "\n").replaceAll('\\"', '"'); };
  return { store, requests, desk, desks, lite, wake, act, call, context, write, edit, say, read, delivered, mails, admin: admin.asClient(), wakes, clock };
}

const FOLDER = "requests/inference-engineer/";

/** Mina asks and agrees to the fee as turns of her conversation; unless `shared` is false, SHARE.md is written too. */
async function hire(on: Awaited<ReturnType<typeof setup>>, shared = true) {
  const { write, context, call } = on;
  await write(`${FOLDER}REQUEST.md`, "# 추론 엔진 엔지니어\n남이 쓴 커널을 읽고 고쳐 본 사람.", 5);
  const agreed = await call("set_request", { request: FOLDER, state: "hiring", company: "Acme", note: "첫해 연봉의 10%" }, context(MINA, 6));
  assert.equal(agreed.ok, true, agreed.modelOutput);
  if (shared) await write(`${FOLDER}SHARE.md`, "Acme에서 추론 엔진 엔지니어를 찾습니다.", 6);
  const [bundle] = await on.requests.requestsAt(on.store, { kind: "person", id: MINA });
  return bundle.request.id;
}

test("the company's own sentences reach the desk word for word, with what Harper had asked, and nothing of the rest of their conversation", async () => {
  const on = await setup();
  await hire(on, false);
  const woken = await on.wake("searches/acme");
  assert.match(woken, /<message from="Mina Han \(Acme\)" at="[^"]+">\n논문은 좋은데 남이 쓴 커널을 안 읽어 본 분들이라 안 맞았어요\.\n<\/message>/);
  assert.match(woken, /첫해 연봉 10%는 좋아요, 진행해 주세요\./);
  assert.match(woken, /지금까지 만난 분들은 어떤 점이 아쉬우셨어요\?/);
  assert.doesNotMatch(woken, /이직 생각/, "what they said of themselves in another turn stays there");
  assert.match(woken, /REQUEST\.md: what the Harper who talks with them wrote down[^>]*>\n# 추론 엔진 엔지니어/);
  assert.match(woken, /SHARE\.md: what people are told of the opening first, as it stands now[^>]*>\n\(not written yet, so nobody may be written to\)/);
  // Nothing of it is handed over twice, however often it is brought up to date.
  const [{ request }] = await on.requests.requestsAt(on.store, { kind: "person", id: MINA });
  await on.desk.syncDesk(on.admin, on.store, request.id);
  await on.desk.syncDesk(on.admin, on.store, request.id);
  assert.equal(await on.wake("searches/acme", 20), "");
  assert.equal((await on.lite.query("select id from public.headhunter_searches")).length, 1);
});

test("once there is a request, what they say in the same sitting reaches the desk, also from turns in which nothing was written down", async () => {
  const on = await setup();
  await hire(on);
  await on.wake("searches/acme");
  // A turn Harper only answered, the turn in which it wrote, and what they went on to say after that.
  on.say(8, "user", "연봉은 9천에서 1억 2천까지 드릴 수 있어요.");
  on.say(9, "assistant", "네, 알겠어요.");
  on.say(10, "user", "출근은 주 3일이에요.");
  await on.edit(`${FOLDER}REQUEST.md`, "남이 쓴 커널을 읽고 고쳐 본 사람.", "남이 쓴 커널을 읽고 고쳐 본 사람. 주 3일 출근.", 10);
  on.say(11, "assistant", "적어 둘게요.");
  on.say(12, "user", "연락한 분이 몇 명인지는 안 알려 주셔도 돼요.");
  on.say(13, "assistant", "네.");
  const [{ request }] = await on.requests.requestsAt(on.store, { kind: "person", id: MINA });
  await on.desk.syncDesk(on.admin, on.store, request.id);
  const woken = await on.wake("searches/acme", 12);
  assert.match(woken, /연봉은 9천에서 1억 2천까지 드릴 수 있어요\./, "said a turn before Harper wrote anything");
  assert.match(woken, /출근은 주 3일이에요\./);
  assert.match(woken, /연락한 분이 몇 명인지는 안 알려 주셔도 돼요\./, "said after the last change, in the same sitting");
  assert.doesNotMatch(woken, /이직 생각/);
  // In the order it was said.
  assert.ok(woken.indexOf("연봉은 9천에서") < woken.indexOf("출근은 주 3일") && woken.indexOf("출근은 주 3일") < woken.indexOf("몇 명인지는"));
});

test("nobody is written to before there is a SHARE.md; once there is, people are written to with it as it stands", async () => {
  const on = await setup();
  await hire(on, false);
  await on.wake("searches/acme");
  const open = () => on.act("searches/acme", "open_conversation", { name: "Seo Lim", profile: "https://github.com/seo-lim", ask: "커널을 읽는 사람이라서." });
  assert.match(await open(), /Not opened: there is no SHARE\.md yet/);
  await on.write(`${FOLDER}SHARE.md`, "Acme에서 추론 엔진 엔지니어를 찾습니다.", 6);
  assert.match(await on.wake("searches/acme", 12), /SHARE\.md is written\. People are told of the opening from it, as it stands when they are written to\./);
  assert.match(await open(), /Conversation opened with Seo Lim/, "a member without connections is written to by mail, as before");
  on.say(8, "user", "회사 이름은 아직 말하지 말아 주세요.");
  await on.edit(`${FOLDER}SHARE.md`, "Acme에서", "한 스타트업에서", 8);
  const changed = await on.wake("searches/acme", 18);
  assert.match(changed, /회사 이름은 아직 말하지 말아 주세요\./);
  assert.match(changed, /- Acme에서 추론 엔진 엔지니어를 찾습니다\.\n\+ 한 스타트업에서/);
  assert.match(changed, /SHARE\.md changed\. People are told of the opening from it, as it stands when they are written to\./);
  assert.match(await on.act("searches/acme", "open_conversation", { name: "Another", profile: "https://github.com/another", ask: "x" }), /no address was found for Another/, "refused for the address alone: nothing waits for a word of theirs on the new text");
});

test("what the desk writes is what the asker's Harper reads, questions stay with that Harper, and their answer comes back as they gave it", async () => {
  const on = await setup();
  await hire(on);
  await on.wake("searches/acme");
  const example = { name: "Someone Public", profile: "https://github.com/public", purpose: "calibration", told: "A public profile, as an example.", forecast: "좋아할 것: 커널 PR 40개." };
  assert.match(await on.act("searches/acme", "send", { text: "예시 두 분입니다.", people: [example] }), /for_team/);
  assert.match(await on.act("searches/acme", "send", { text: "# 먼저 봐 주세요\n1. Someone Public — vLLM 커널을 고쳐 온 분.", people: [example], for_team: "예시 한 명" }), /With the Harper who talks with the company/);
  assert.match(await on.act("searches/acme", "ask_company", { text: "- 연구자와 구현자 중 누가 먼저인가요? 왜: 찾는 곳이 달라집니다. 지금 짐작: 구현자.", soon: false }), /It asks when they next talk/);
  on.delivered.length = 0;
  await on.wakes.tickConnections(on.admin, { force: true });
  assert.deepEqual(on.delivered.map(item => item.wake.kind), ["found_more"], "one run, though two files changed");
  const told = JSON.stringify(on.delivered[0].payload);
  assert.match(told, /SEARCH\.md has it/);
  assert.match(told, /연구자와 구현자 중 누가 먼저인가요/);
  assert.match(await on.read(MINA, `${FOLDER}SEARCH.md`), /vLLM 커널을 고쳐 온 분/);
  const { readConnectionsCore } = await import("@/lib/career/workspace/adapters/connections");
  const core = await readConnectionsCore({ admin: on.admin, userId: MINA, locale: "ko", timeZone: "Asia/Seoul", runKind: "chat", provenance: { externalRead: false, sourceRefs: [] }, connections: true } as never);
  assert.match(core.indexes.join("\n"), /QUESTIONS\.md \(for you alone\):\n  - 연구자와 구현자 중/);
  // Taken once.
  on.delivered.length = 0;
  await on.wakes.tickConnections(on.admin, { force: true });
  assert.deepEqual(on.delivered, []);
  // What they make of it, in their words, beside what the desk had expected.
  on.say(8, "user", "1번 좋네요. 이런 분이면 바로 만나 볼게요. 구현자가 먼저예요.");
  await on.edit(`${FOLDER}REQUEST.md`, "고쳐 본 사람.", "고쳐 본 사람.\n구현자가 먼저.", 8);
  const back = await on.wake("searches/acme", 12);
  assert.match(back, /1번 좋네요\. 이런 분이면 바로 만나 볼게요\. 구현자가 먼저예요\./);
  assert.match(back, /\+ 구현자가 먼저\./);
  assert.match(await on.act("searches/acme", "record_outcome", { name: "Someone Public", profile: "https://github.com/public", what: "example_liked", why: "바로 만나겠다", for_team: "예시 통과" }), /Your forecast when you showed them: 좋아할 것/);
});

test("a member is asked by their own Harper, their yes reaches the desk and not the company, and the company meets them after the recommendation", async () => {
  const on = await setup();
  const requestId = await hire(on);
  await on.wake("searches/acme");
  const jun = { name: "Jun Oh", profile: JUN_PAGE };
  // The asker's Harper speaks of the looking as its own work, and knows whether it has begun.
  assert.match(await on.read(MINA, "requests/"), /you have not written to anyone for it yet, nobody has said they would talk so far/);
  assert.match(await on.act("searches/acme", "can_reach", { people: [jun] }), /a member of Harper, whose own Harper tells them/);
  assert.match(await on.act("searches/acme", "open_conversation", { ...jun, ask: "KV cache 이력" }), /with `for_them` and `for_team`/);
  assert.match(await on.act("searches/acme", "open_conversation", { ...jun, ask: "KV cache 이력", for_them: "KV cache를 직접 고치신 글을 읽고 떠올렸어요.", for_team: "준 님께 묻습니다" }), /is a member of Harper/);
  on.delivered.length = 0;
  await on.wakes.tickConnections(on.admin, { force: true });
  assert.deepEqual(on.delivered.map(item => [item.wake.personId, item.wake.kind]), [[JUN, "ask_received"]]);
  assert.equal(on.mails.filter(mail => mail.party === "person").length, 0, "no mail goes beside it");
  assert.match(await on.read(MINA, "requests/"), /you have written to one person for it, on \d{4}-\d{2}-\d{2} \d{2}:\d{2}; they have not written back yet, nobody has said they would talk so far/, "how many and when, and never who");
  assert.doesNotMatch(await on.read(MINA, "requests/"), /Jun/);
  // Before a word of theirs, the company learns nothing of them: not as an example, not on the request's page.
  assert.match(await on.act("searches/acme", "send", { text: "x", people: [{ ...jun, purpose: "calibration", told: "x" }], for_team: "x" }), /has not said yes, so the company learns nothing of them yet/);
  const [ask] = await on.requests.asksFor(on.store, JUN);
  assert.match(await on.read(JUN, `asks/${on.requests.outsideName(ask.request)}.md`), /KV cache를 직접 고치신 글을 읽고 떠올렸어요/);

  on.delivered.length = 0;
  const { deliverWakes } = on.wakes;
  const yes = await on.requests.answerAsk(on.store, { requestId, personId: JUN, answer: "yes", by: "person", note: "재택이 되면 좋겠어요." });
  await deliverWakes(on.admin, yes.wakes);
  assert.deepEqual(on.delivered, [], "the company's Harper is not woken by it");
  assert.doesNotMatch(await on.read(MINA, `${FOLDER}people.md`), /Jun/);
  const woken = await on.wake("searches/acme", 12);
  assert.match(woken, /Jun Oh said yes when their own Harper asked them/);
  assert.match(woken, /재택이 되면 좋겠어요\./);
  assert.match(woken, /agreed that the company may learn who they are/);

  assert.match(await on.act("searches/acme", "send", { text: "# 준 오 님을 추천합니다", people: [{ ...jun, purpose: "recommendation", told: "추천", forecast: "만날 것" }], for_team: "추천" }), /With the Harper who talks/);
  await on.wakes.tickConnections(on.admin, { force: true });
  assert.match(await on.read(MINA, `${FOLDER}people.md`), /Jun Oh/);
  const met = await on.call("answer_person", { request: FOLDER, person: on.requests.personRef(JUN), decision: "meet" }, on.context(MINA, 6));
  assert.match(met.modelOutput, /Connected on/);
  assert.match(await on.wake("searches/acme", 18), /The company decided to meet Jun Oh/);
  assert.match(await on.act("searches/acme", "introduce", { person: "people/jun-infer", text: "x", subject: "x", for_team: "x" }), /introduced the moment the company decides/);
});

test("someone the desk introduced by mail is on the request as a person the company is meeting, with the talk that was set", async () => {
  const on = await setup();
  const requestId = await hire(on);
  await on.wake("searches/acme");
  const [{ id: searchId }] = await on.lite.query("select id from public.headhunter_searches where request_id = $1", [requestId]);
  const at = new Date(Date.now() - 3_600_000).toISOString();
  await on.lite.query("insert into public.headhunter_people (id, name, refs, reply_token, created_at) values ('seo-lim', 'Seo Lim', $1, 'tok-seo', $2)", [["https://github.com/seo-lim"], at]);
  const meeting = { at: new Date(Date.now() + 2 * 86_400_000).toISOString(), minutes: 40, link: "https://meet.google.com/abc-defg-hij" };
  await on.desks.addMessage({
    ts: at, desk: `searches/${searchId}`, dir: "out", party: "company", who: "Harper", channel: "email", subject: "Seo Lim 님을 소개합니다", text: "두 분을 소개합니다.",
    delivery: "sent", introFor: "people/seo-lim", to: ["mina@acme.test", "seo@mail.test"], meta: { meeting },
  } as never);
  // What the company's Harper knows: who, when, where, and that the mail already put it in both calendars.
  assert.match(await on.read(MINA, "requests/"), /Seo Lim[^\n]*on Google Meet at https:\/\/meet\.google\.com\/abc-defg-hij; that mail carries the calendar invitation for it/);
  // What the company sees on the request's page: a person they are meeting, not a search still waiting for a time.
  const { screenSession, screenOverview } = await import("./screens");
  const overview = await screenOverview((await screenSession(on.admin, MINA))!, "mina@acme.test");
  assert.ok(overview.on);
  const [page] = overview.requests;
  assert.equal(page.connected, 1);
  const [person] = page.people.filter(item => item.introduced);
  assert.deepEqual([person.name, person.stage, person.link, person.meeting?.link], ["Seo Lim", "connected", "https://github.com/seo-lim", meeting.link]);
  assert.deepEqual(page.events.filter(event => ["introduced", "meeting_set"].includes(event.kind)).map(event => event.kind).sort(), ["introduced", "meeting_set"]);
});

test("without a database of its own on this machine nothing of a hire leaves the local store", async () => {
  const on = await setup();
  on.desk.setDeskDb(null);
  const before = process.env.HEADHUNTER_DATABASE_URL;
  delete process.env.HEADHUNTER_DATABASE_URL;
  try {
    const requestId = await hire(on);
    assert.equal(await on.desk.syncDesk(on.admin, on.store, requestId), false);
    process.env.HEADHUNTER_DATABASE_URL = "postgres://user@db.example.supabase.co:5432/postgres";
    assert.equal(await on.desk.syncDesk(on.admin, on.store, requestId), false);
    assert.equal((await on.lite.query("select 1 from public.headhunter_searches")).length, 0);
  } finally {
    if (before === undefined) delete process.env.HEADHUNTER_DATABASE_URL;
    else process.env.HEADHUNTER_DATABASE_URL = before;
  }
});

test("what the headhunter mailed a member counts when others would ask them, and a stop counts everywhere", async () => {
  const on = await setup();
  const { unansweredBefore, pendingAsks, mayReachPerson } = await import("./people");
  const now = () => new Date().toISOString();
  const mail = (id: string, person: string, dir: string) => on.lite.query(
    "insert into public.headhunter_messages (id, ts, desk, dir, party, who, channel, body, delivery) values ($1, $2, $3, $4, 'person', 'Jun', 'email', 'x', $5)", [id, now(), `people/${person}`, dir, dir === "out" ? "sent" : null]);
  for (const [id, token] of [["jun", "t1"], ["jun-2", "t2"], ["jun-3", "t3"]])
    await on.lite.query("insert into public.headhunter_people (id, name, reply_token, talent_id, created_at) values ($1, 'Jun', $2, $3, $4)", [id, token, JUN, now()]);
  await mail("m1", "jun", "out");
  await mail("m2", "jun-2", "out");
  assert.equal((await pendingAsks(on.store)).get(JUN), 2, "two mails wait for them");
  assert.equal(await mayReachPerson(on.admin, on.store, JUN), null, "which keeps nobody from asking them");
  await mail("m3", "jun-3", "out");
  assert.equal((await unansweredBefore(on.store, JUN))?.count, 3, "three in a row without an answer: their own Harper is told");
  assert.equal(await mayReachPerson(on.admin, on.store, JUN), null, "and they can still be asked");
  await mail("m4", "jun", "in");
  assert.ok(((await unansweredBefore(on.store, JUN))?.count ?? 0) < 3, "the one they answered is no longer among them");
  await on.lite.query("update public.headhunter_people set suppressed_at = $1 where id = 'jun'", [now()]);
  assert.notEqual(await mayReachPerson(on.admin, on.store, JUN), null, "they told Harper to stop writing");
});
