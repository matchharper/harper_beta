/**
 * Found work as one person's Harper gets it: closest first, one per poster, nothing from where they work or from a
 * company they blocked, and a file that states only what the post states.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import {
  addressFirst, answerFound, foundByName, foundFor, foundIndexLine, foundName, foundNameOf, foundPath, foundState, isFoundPath, noteWeighed, payLine, renderFound, renderFoundList, respondLine, weighedBefore, type FoundWork, noteShortSearch, shortSearchRequests, shortSearchWords, noteWanted, foundFunnel,
} from "./found";
import { addGuestMail, guestIdOf, type GuestMail } from "./guests";
import { LocalConnectionStore } from "./localStore";
import { setPeopleEmbedder } from "./peopleSearch";

const ME = "aaaaaaaa-0000-4000-a000-000000000001";
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const newStore = () => new LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-found-")));

const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n), source: "wishket", source_url: `https://board.test/${n}`, canonical_url: null, apply_url: null, stage: "itemized", status: "open",
  title: `Work ${n}`, kind: "freelance", poster_type: "company", poster_name: `Poster ${n}`, summary: null, pay: null, pay_min: null, pay_max: null,
  pay_currency: null, pay_period: null, location_text: null, work_mode: "remote", country_code: "KR", countries: [], worldwide: null,
  hours_per_week: null, time_slots: [], duration_text: null, deadline: null, deadline_open_ended: null, posted_at: "2026-12-20T03:00:00Z",
  member_view: "apply_link", platform: "위시켓", language: "ko", requirements: null, role_id: null, extra: {}, ...over,
});

function world(rows: Array<Record<string, unknown>>, over: Record<string, Array<Record<string, unknown>>> = {}) {
  const sql: string[] = [];
  const admin = new FakeAdmin({
    talent_users: [{ user_id: ME, name: "Mina Cho", email: "mina@mail.test", headline: "Data analyst", location: "Seoul" }],
    talent_setting: [{ user_id: ME, profile_visibility: "open", engagement_types: ["fractional"], blocked_companies: ["Blocked Co., Ltd."] }],
    talent_experiences: [{ talent_id: ME, role: "Data analyst", company_name: "Toss", start_date: "2022-03-01", end_date: null, description: "Dashboards" }],
    talent_educations: [],
    talent_location_facets: [{ talent_id: ME, country_code: "kr" }],
    found_posts: rows,
    ...over,
  }, {
    // The database orders them (found.database.test.ts); here it answers in the order given.
    search_external_roles_v2: args => { sql.push(String(args.p_sql)); return rows.map((item, index) => ({ ...item, closeness: 0.9 - index * 0.1 })); },
  });
  return { admin: admin.asClient(), sql };
}

test("names: a file under found/ is the first twelve digits of the id", () => {
  assert.equal(foundName("3F2A9C1E-7B4D-4000-8000-000000000000"), "3f2a9c1e7b4d");
  assert.equal(foundPath("3f2a9c1e7b4d"), "found/3f2a9c1e7b4d.md");
  for (const written of ["found/3f2a9c1e7b4d.md", "/found/3F2A9C1E7B4D", "3f2a9c1e7b4d.md"]) assert.equal(foundNameOf(written), "3f2a9c1e7b4d");
  for (const written of ["open/request-3f2a9c1e.md", "found/short.md", "role:3f2a9c1e7b4d", null]) assert.equal(foundNameOf(written), null);
  assert.ok(isFoundPath("found/3f2a9c1e7b4d.md") && !isFoundPath("open/x.md") && !isFoundPath("found/a/b.md"));
});

test("for one person: their country and card go into the search, one per poster, none from their own or a blocked company", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const { admin, sql } = world([
    row(1), row(2, { poster_name: "Poster 1" }), row(3, { poster_name: "TOSS" }), row(4, { poster_name: "Blocked Co Ltd" }),
    row(5, { poster_name: null }), row(6, { poster_name: null }), row(7, { member_view: "hidden" }), row(8),
  ]);
  const result = await foundFor(admin, newStore(), { personId: ME, limit: 5, exclude: [foundPath(foundName(id(9)))] });
  assert.equal(result.method, "meaning");
  assert.equal(result.country, "KR");
  // 2 is the same poster as 1; 3 is where they work; 4 is blocked; 6 has no poster and the same source as 5; 7 cannot be shown.
  assert.deepEqual(result.items.map(item => item.title), ["Work 1", "Work 5", "Work 8"]);
  assert.equal(result.items[0].closeness, 0.9);
  assert.match(sql[0], /i\.country_code = 'KR'/);
  assert.match(sql[0], new RegExp(`NOT IN \\('${foundName(id(9))}'\\)`));
  assert.match(sql[0], new RegExp(`r\\.talent_id = '${ME}'::uuid`));
  assert.match(sql[0], /subvector\(i\.title_embedding, 1, 4\)/);
  setPeopleEmbedder(null);
});

test("posts people wrote: one per writer, the companies' own people are not held back, search firms take a small share", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const wrote = (n: number, who: string, role: string | null, over: Record<string, unknown> = {}) => row(n, {
    source: "post_search", poster_name: null, poster_type: "person", author_profile_url: `https://www.linkedin.com/in/${who}/`,
    member_view: "interest", contact_route: "posted_email", extra: role ? { poster_role: role } : {}, ...over,
  });
  const posts = world([
    wrote(1, "firm-a", "search_firm"), wrote(2, "firm-b", "search_firm"), wrote(3, "firm-c", "search_firm"), wrote(4, "relay-a", "relay"),
    wrote(5, "founder-a", "founder"), wrote(6, "founder-a", "founder"), wrote(7, "hr-a", "employee"), wrote(8, "hr-b", "employee"),
  ]);
  const shown = await foundFor(posts.admin, newStore(), { personId: ME, limit: 5 });
  // Two of the four posted for others; one of the founder's two; both of the companies' own.
  assert.deepEqual(shown.items.map(item => item.title), ["Work 1", "Work 2", "Work 5", "Work 7", "Work 8"]);
  const text = renderFoundList(shown.items);
  assert.match(text, /Posted by: not stated \(a search firm, for a client\)/);
  assert.match(text, /Posted by: not stated \(someone who runs the company\)/);
  assert.doesNotMatch(text, /founder-a|firm-a|linkedin\.com\/in/);
  // Nothing else to show: search firms still do not fill the places.
  const only = world([1, 2, 3, 4].map(n => wrote(n, `firm-${n}`, "search_firm")));
  assert.equal((await foundFor(only.admin, newStore(), { personId: ME, limit: 4 })).items.length, 1);
  // Who wrote it could not be told: the source keeps to its share, but each writer counts for themselves.
  const unknown = world([...[1, 2, 3].map(n => wrote(n, `person-${n}`, null)), row(4), row(5, { source: "himalayas" })]);
  assert.deepEqual((await foundFor(unknown.admin, newStore(), { personId: ME, limit: 4 })).items.map(item => item.title), ["Work 1", "Work 2", "Work 4", "Work 5"]);
  setPeopleEmbedder(null);
});

test("a post that hides who is hiring behind a search firm comes last, only into places nothing else fills; one that names the company is like any other", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const wrote = (n: number, role: string, employer: string | null, name = "", over: Record<string, unknown> = {}) => row(n, {
    source: "post_search", poster_name: null, poster_type: "person", author_profile_url: `https://www.linkedin.com/in/p${n}/`, member_view: "interest", contact_route: "posted_email",
    extra: { poster_role: role, classify: { employer, employer_name: name }, ...(employer === "hidden" ? { middleman: true } : {}) }, ...over,
  });
  const titles = async (rows: ReturnType<typeof row>[], limit: number, more: Record<string, unknown> = {}) =>
    (await foundFor(world(rows).admin, newStore(), { personId: ME, limit, ...more })).items.map(item => item.title);
  const hidden = [1, 2, 3].map(n => wrote(n, "search_firm", "hidden"));
  const named = [4, 5, 6, 7].map(n => wrote(n, "search_firm", "named", `Client ${n}`));
  // The four that name their company fill the places though the hidden ones are closer, and are not held to a share.
  assert.deepEqual(await titles([...hidden, ...named], 4), ["Work 4", "Work 5", "Work 6", "Work 7"]);
  // One place is left empty: one hidden post takes it, last. With more left empty, still only a quarter of the places.
  assert.deepEqual(await titles([...hidden, ...named], 5), ["Work 4", "Work 5", "Work 6", "Work 7", "Work 1"]);
  assert.deepEqual(await titles(hidden, 8), ["Work 1", "Work 2"]);
  // A search Harper typed gets them too, after the rest.
  assert.deepEqual(await titles([...hidden, ...named.slice(0, 1)], 3, { words: ["work"] }), ["Work 4", "Work 1", "Work 2"]);
  // The rows read are not used up by them either.
  const { admin, sql } = world(named);
  const shown = await foundFor(admin, newStore(), { personId: ME, limit: 4 });
  assert.match(sql[0], /ORDER BY CASE WHEN i\.extra ->> 'middleman' = 'true' THEN 1 ELSE 0 END, /);
  // What Harper reads says who is hiring, or that the post does not.
  assert.match(renderFoundList(shown.items), /Posted by: not stated \(a search firm, for a client\)\n- Who is hiring: Client 4 \(as read from the post\)/);
  const only = (await foundFor(world(hidden).admin, newStore(), { personId: ME, limit: 4 })).items;
  assert.match(renderFoundList(only), /Who is hiring: the post does not say\. It can only be answered through whoever posted it\./);
  setPeopleEmbedder(null);
});

test("one board does not fill the places while other boards have something to show, and fills them when they do not", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  // The six closest are from one board; two other boards follow.
  const mixed = world([
    ...[1, 2, 3, 4, 5, 6].map(n => row(n, { source: "aitrainer" })),
    row(7, { source: "wishket" }), row(8, { source: "wishket" }), row(9, { source: "himalayas" }),
  ]);
  const shown = await foundFor(mixed.admin, newStore(), { personId: ME, limit: 5 });
  assert.deepEqual(shown.items.map(item => `${item.source}:${item.title}`), ["aitrainer:Work 1", "aitrainer:Work 2", "wishket:Work 7", "wishket:Work 8", "himalayas:Work 9"]);
  // Only one board has anything: nothing is held back.
  const single = world([1, 2, 3, 4, 5, 6].map(n => row(n, { source: "aitrainer" })));
  assert.equal((await foundFor(single.admin, newStore(), { personId: ME, limit: 5 })).items.length, 5);
  // Two boards, five places: the second board gives its two and the first fills the rest, still closest first.
  const two = world([...[1, 2, 3, 4].map(n => row(n, { source: "aitrainer" })), row(5, { source: "wishket" }), row(6, { source: "wishket" })]);
  assert.deepEqual((await foundFor(two.admin, newStore(), { personId: ME, limit: 5 })).items.map(item => item.title), ["Work 1", "Work 2", "Work 3", "Work 5", "Work 6"]);
  // A search Harper typed is answered as asked.
  const asked = await foundFor(mixed.admin, newStore(), { personId: ME, limit: 5, words: ["work"] });
  assert.deepEqual(asked.items.map(item => item.title), ["Work 1", "Work 2", "Work 3", "Work 4", "Work 5"]);
  setPeopleEmbedder(null);
});

test("whether it pays is said in five different ways, and never guessed", async () => {
  const line = async (extra: Record<string, unknown>, over: Record<string, unknown> = {}) => {
    const { admin } = world([row(1, { extra, ...over })]);
    return payLine((await foundByName(admin, foundName(id(1)), new Date("2026-12-24T00:00:00Z")))!.pay);
  };
  assert.equal(await line({ pay_status: "paid", pay_status_why: "word:원고료" }), "paid, but the amount is not stated in the post");
  assert.equal(await line({ pay_status: "unknown", pay_status_why: "" }), "the post does not say whether it pays");
  assert.equal(await line({ pay_status: "unpaid", pay_status_why: "model:별도의 보수 없이" }), 'unpaid, the post says so ("별도의 보수 없이")');
  assert.equal(await line({ pay_status: "share", pay_status_why: "word:수익 나면 배분" }), "no pay: a share of the equity or the income instead");
  assert.equal(await line({ pay_status: "commission", pay_status_why: "word:commission-only" }), "commission only, nothing fixed is paid");
  assert.equal(await line({ pay_status: "stated", pay_status_why: "text:사례비 7만원" }), 'an amount is written in the post ("사례비 7만원")');
  const amount = { pay_min: 2500000, pay_currency: "KRW", pay_period: "month" };
  assert.equal(await line({ pay_status: "stated", pay_status_why: "amount" }, amount), "KRW 2,500,000 a month");
  assert.equal(await line({ pay_status: "commission", pay_status_why: "word:기본급 없" }, amount), "KRW 2,500,000 a month (commission only, nothing fixed is paid)");
  // A row from before the collector kept it reads as it did.
  assert.equal(await line({}), "no amount is stated in the post");
});

test("posts for a teammate, a co-founder or a talk come behind the paid ones, one in five at most, and only when closer than the last", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const team = (n: number, over: Record<string, unknown> = {}) => row(n, { source: `s${n}`, kind: "team", extra: { pay_status: "unknown", pay_status_why: "" }, ...over });
  const paid = (n: number) => row(n, { source: `s${n}`, extra: { pay_status: "paid", pay_status_why: "kind:freelance" } });
  const titles = async (rows: Array<Record<string, unknown>>, over: Partial<Parameters<typeof foundFor>[2]> = {}) =>
    (await foundFor(world(rows).admin, newStore(), { personId: ME, limit: 5, ...over })).items.map(item => item.title);
  // Closest first: two team posts stand first and third. One takes the last place, after the paid ones.
  assert.deepEqual(await titles([team(1), paid(2), team(3), paid(4), paid(5), paid(6), paid(7), paid(8)]), ["Work 2", "Work 4", "Work 5", "Work 6", "Work 1"]);
  // Further from the person than every paid one shown: it stays out.
  assert.deepEqual(await titles([paid(1), paid(2), paid(3), paid(4), paid(5), team(6)]), ["Work 1", "Work 2", "Work 3", "Work 4", "Work 5"]);
  // Little else to show: still one of five, and none when fewer than five are taken.
  assert.deepEqual(await titles([team(1), team(2), paid(3), team(4)]), ["Work 3", "Work 1"]);
  assert.deepEqual(await titles([team(1), paid(2)], { limit: 4 }), ["Work 2"]);
  // Freelance work that pays by commission only, or in shares, is held to the same.
  const shares = row(1, { source: "a", extra: { pay_status: "share", pay_status_why: "word:지분" } }), commission = row(2, { source: "b", extra: { pay_status: "commission", pay_status_why: "word:commission" } });
  assert.deepEqual(await titles([shares, commission, paid(3)]), ["Work 3", "Work 1"]);
  // A teammate who is paid is paid work; what Harper asks for by words or by kind is answered as asked.
  assert.deepEqual(await titles([team(1, { extra: { pay_status: "stated", pay_status_why: "text:월 100만원" } }), paid(2)]), ["Work 1", "Work 2"]);
  assert.deepEqual(await titles([team(1), team(2), paid(3)], { words: ["work"] }), ["Work 1", "Work 2", "Work 3"]);
  assert.deepEqual(await titles([team(1), team(2)], { kinds: ["team"] }), ["Work 1", "Work 2"]);
  const { admin, sql } = world([team(1)]);
  await foundFor(admin, newStore(), { personId: ME, limit: 5 });
  assert.match(sql[0], /'cofounder','team','coffee_chat'/);
  const text = renderFound((await foundByName(admin, foundName(id(1)), new Date("2026-12-24T00:00:00Z")))!);
  assert.match(text, /- Kind: looking for a teammate \(a side project or a team just starting\)\n/);
  assert.match(text, /- Pay: the post does not say whether it pays\n/);
  setPeopleEmbedder(null);
});

test("a post that gives no hint of where it is open comes after those that say; a country read from the text is told as read", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const bare = { country_code: null, countries: [], worldwide: null };
  const rows = [
    row(1, { source: "a", ...bare, member_view: "interest", contact_route: "posted_email", extra: { who: "unclear" } }), row(2, { source: "b" }),
    row(3, { source: "c", ...bare, worldwide: true, extra: { who: "anywhere", country_basis: "model" } }), row(4, { source: "d", extra: { who: "unclear" } }),
  ];
  const { admin, sql } = world(rows);
  const items = (await foundFor(admin, newStore(), { personId: ME, limit: 5 })).items;
  // Work 4 has a country from its board, so nothing about it is unclear.
  assert.deepEqual(items.map(item => item.title), ["Work 2", "Work 3", "Work 4", "Work 1"]);
  assert.match(sql[0], /'who' = 'unclear' THEN 0\.05/);
  assert.match(renderFound(items[1]), /open to people anywhere \(as read from the post\)/);
  setPeopleEmbedder(null);
});

test("when meaning cannot be compared, the ones that share rare words with their card come first", async () => {
  setPeopleEmbedder(async () => { throw new Error("no embedder"); });
  const { admin, sql } = world([row(1, { title: "Logo design" }), row(2, { title: "Dashboards for a clinic" }), row(3, { title: "Video editing" })]);
  const result = await foundFor(admin, newStore(), { personId: ME, limit: 5 });
  assert.equal(result.method, "words");
  assert.deepEqual(result.items.map(item => item.title), ["Dashboards for a clinic"]);
  assert.doesNotMatch(sql[0], /subvector/);
  setPeopleEmbedder(null);
});

test("where an amount comes from is read from what the collector kept", async () => {
  const now = new Date("2026-12-23T00:00:00Z");
  const paid = { pay_min: 20, pay_max: 40, pay_currency: "USD", pay_period: "hour" };
  const { admin } = world([
    row(1, { ...paid, pay: { estimated: false } }),
    row(2, { ...paid, pay: { estimated: true }, extra: { pay_from_aggregator: true, pay_source: "estimate" } }),
    row(3, { ...paid, pay: { estimated: false }, extra: { pay_from_aggregator: true, pay_source: "band" } }),
    row(4, { ...paid, pay: { estimated: false }, extra: { pay_from_aggregator: true, pay_source: "listing" } }),
    row(5, { hours_per_week: null, time_slots: ["full_time"], extra: { hours_text: "10 - 20 hrs a week" } }),
  ]);
  const basis = async (n: number) => (await foundByName(admin, foundName(id(n)), now))?.pay?.basis;
  assert.deepEqual([await basis(1), await basis(2), await basis(3), await basis(4)], ["stated", "estimated", "listed", "stated"]);
  // Hours a board gives as a range, and a board's word that a contract is full-time, come through as written.
  const ranged = await foundByName(admin, foundName(id(5)), now);
  assert.deepEqual([ranged?.hoursPerWeek, ranged?.hoursText, ranged?.timeSlots], [null, "10 - 20 hrs a week", ["full_time"]]);
});

test("by name: only while it is open and may be shown", async () => {
  const { admin } = world([row(1), row(2, { status: "closed" }), row(3, { deadline: "2026-12-01T00:00:00Z" }), row(4, { member_view: "team_queue" }), row(5, { deadline: "2027-03-01T00:00:00Z" })]);
  const now = new Date("2026-12-23T00:00:00Z");
  assert.equal((await foundByName(admin, foundPath(foundName(id(1))), now))?.title, "Work 1");
  assert.equal((await foundByName(admin, foundName(id(5)), now))?.title, "Work 5");
  for (const n of [2, 3, 4]) assert.equal(await foundByName(admin, foundName(id(n)), now), null);
  assert.equal(await foundByName(admin, "open/request-1.md", now), null);
});

const work = (over: Partial<FoundWork> = {}): FoundWork => ({
  id: id(1), name: foundName(id(1)), title: "AI model evaluation (Korean)", kind: "freelance", poster: "Mercor", posterType: "company", posterRole: null, writtenFrom: null,
  summary: "Rate and correct Korean answers of a language model.", pay: { min: 40, max: 70, currency: "USD", period: "hour", text: "$40-70/hr", basis: "stated" },
  place: null, workMode: "remote", countries: ["KR", "US"], worldwide: false, hoursPerWeek: 10, timeSlots: ["weekend", "weekday_evening"], duration: "3 months",
  deadline: "2027-01-05T14:59:00Z", openEnded: false, postedAt: "2026-12-20T03:00:00Z", respond: "apply_link", address: false, addressFrom: null, replyThere: false, platform: "Mercor", link: "https://mercor.test/jobs/1",
  language: "en", must: ["Native Korean"], nice: [], source: "aitrainer", bodyKept: true, roleId: null, ...over,
});

test("the file states what the post states, and says so where it states nothing", () => {
  const seoul = (value: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date(value));
  const text = renderFound(work(), seoul);
  assert.match(text, /^# found\/000000010000\.md\n/);
  assert.match(text, /- Pay: USD 40–70 an hour\n/);
  assert.match(text, /- Time: about 10 hours a week · weekends, weekday evenings · 3 months\n/);
  assert.match(text, /- Where: remote · open to people in KR, US\n/);
  assert.match(text, /- Posted 2026-12-20 · closes 2027-01-05\n/);
  assert.match(text, /They read it and apply on Mercor themselves, through the link\. Harper cannot apply or write for them there, and cannot tell them whether it reached anyone\./);
  assert.doesNotMatch(text, /T\d\d:\d\d|Z\b/);
  // A range of hours stays the range the board wrote.
  assert.match(renderFound(work({ kind: "part_time", hoursPerWeek: null, hoursText: "10 - 20 hrs a week", timeSlots: [], duration: null })), /- Time: 10 - 20 hrs a week\n/);
  // An on-site contract a board marks as full-time is told as such: Harper must not offer it as something to do beside a job.
  assert.match(renderFound(work({ kind: "contract", workMode: "onsite", hoursPerWeek: null, timeSlots: ["full_time"], duration: "12개월" })), /- Time: full-time hours for its length · 12개월\n/);
  const bare = renderFound(work({ pay: null, hoursPerWeek: null, timeSlots: [], duration: null, countries: [], worldwide: null, workMode: null, deadline: null, openEnded: null, postedAt: null, respond: "interest", platform: null, bodyKept: false, must: [], summary: null }));
  assert.match(bare, /- Pay: no amount is stated in the post\n- Time: not stated\n- Where: which countries it is open to is not stated\n- Posting date not stated · no closing date is stated\n/);
  assert.match(bare, /Nothing goes out until they say they want it to\./);
  assert.match(bare, /kept one line and the link/);
  assert.equal(payLine({ min: 30000, max: 30000, currency: "KRW", period: "hour", text: null, basis: "stated" }), "KRW 30,000 an hour");
  // An amount the post itself does not state is never shown as if it did.
  assert.match(payLine({ min: 20, max: 40, currency: "USD", period: "hour", text: null, basis: "estimated" }), /^USD 20–40 an hour \(an estimate by the site that listed it; the post states no amount\)$/);
  assert.match(payLine({ min: 20, max: 40, currency: "USD", period: "hour", text: null, basis: "listed" }), /not checked against the post/);
  assert.equal(foundIndexLine(work()), "- found/000000010000.md · AI model evaluation (Korean) · Mercor · freelance project · pay: USD 40–70 an hour · remote · open to people in KR, US");
  // Several at once: the note about what found work is appears once, in the caller's heading, not under each.
  const list = renderFoundList([work(), work({ id: id(2), name: foundName(id(2)), title: "Second" })]);
  assert.equal(list.split("### found/").length - 1, 2);
  assert.doesNotMatch(list, /collector read/);
});

test("their answer to one is kept, and a later answer replaces it", async () => {
  const store = newStore();
  assert.deepEqual(await foundState(store, ME), { answers: {}, weighed: {} });
  const at = new Date("2026-12-23T01:00:00Z");
  await answerFound(store, { personId: ME, name: "found/000000010000.md", answer: "interested", at });
  await answerFound(store, { personId: ME, name: "000000020000", answer: "dismissed", reason: "  too far  ", at });
  await answerFound(store, { personId: ME, name: "000000010000", answer: "applied", at });
  assert.deepEqual((await foundState(store, ME)).answers, {
    "000000010000": { answer: "applied", at: at.toISOString() },
    "000000020000": { answer: "dismissed", at: at.toISOString(), reason: "too far" },
  });
  await assert.rejects(answerFound(store, { personId: ME, name: "open/x.md", answer: "interested" }));
  // What a default run started from is kept beside the answers, and neither write loses the other's.
  await noteWeighed(store, { personId: ME, names: ["found/000000030000.md", "000000010000", "open/x.md"], runId: "run-1", at });
  await answerFound(store, { personId: ME, name: "000000030000", answer: "interested", at });
  const state = await foundState(store, ME);
  assert.deepEqual(state.weighed, { "000000030000": { run: "run-1", at: at.toISOString() }, "000000010000": { run: "run-1", at: at.toISOString() } });
  assert.equal(Object.keys(state.answers).length, 3);
  assert.deepEqual(weighedBefore(state, "run-1"), []);
  assert.deepEqual(weighedBefore(state, "run-2").sort(), ["000000010000", "000000030000"]);
});

test("posts that give an address come first in what Harper is handed, then ones whose address was found elsewhere", () => {
  const a = work({ id: "a", name: "a", respond: "apply_link", address: false, addressFrom: null });
  const b = work({ id: "b", name: "b", respond: "interest", address: true, addressFrom: "post" });
  const c = work({ id: "c", name: "c", respond: "interest", address: false, addressFrom: null });
  const d = work({ id: "d", name: "d", respond: "interest", address: true, addressFrom: "elsewhere" });
  assert.deepEqual(addressFirst([a, d, b, c], true).map(item => item.name), ["b", "d", "a", "c"]);
  assert.deepEqual(addressFirst([a, b, c], false).map(item => item.name), ["a", "b", "c"]);       // a search Harper typed keeps its order
  assert.match(respondLine(d), /found elsewhere.*less certain/);
  assert.match(respondLine(work({ respond: "apply_link", replyThere: true, platform: null })), /answer whoever wrote it there themselves/);
  assert.match(respondLine(b), /address to write to/);
  assert.match(respondLine(a), /cannot tell them whether it reached anyone/);
  assert.match(respondLine(c), /application form/);
});

test("a search that found too little is counted by its words, and only words several people came up short on are handed to the collector", async () => {
  const store = newStore();
  const at = new Date("2026-12-24T05:00:00Z"), other = "00000000-0000-0000-0000-0000000000b2", third = "00000000-0000-0000-0000-0000000000b3";
  assert.equal(shortSearchWords(["  프리랜서", "번역  "]), "프리랜서 번역");
  for (const kept of [["kim@x.test"], ["https://x.test"], ["01012345678"], ["a".repeat(61)], [" "]]) assert.equal(shortSearchWords(kept), null);
  assert.equal(await noteShortSearch(store, { personId: ME, words: ["프리랜서", "번역"], country: "kr", got: 1, at }), true);
  assert.equal(await noteShortSearch(store, { personId: ME, words: ["프리랜서 번역"], country: "KR", got: 0, at }), true);          // the same person again that day
  assert.equal(await noteShortSearch(store, { personId: other, words: ["프리랜서 번역"], country: "KR", got: 2, at }), true);
  assert.equal(await noteShortSearch(store, { personId: other, words: ["주말 강의"], country: "KR", got: 0, at }), true);             // one person only
  assert.equal(await noteShortSearch(store, { personId: third, words: ["프리랜서 번역"], country: "US", got: 3, at }), false);        // found enough
  assert.equal(await noteShortSearch(store, { personId: third, words: ["kim@x.test"], country: "KR", got: 0, at }), false);
  const handed = await shortSearchRequests(store, new Date("2026-12-25T00:00:00Z"));
  assert.deepEqual(handed.requests, { "프리랜서 번역": 2 });                                                                           // two people, not three searches
  assert.deepEqual(handed.by_country, { KR: { "프리랜서 번역": 2 } });
  assert.doesNotMatch(JSON.stringify(handed), new RegExp(`${ME}|${other}`));
  assert.deepEqual((await shortSearchRequests(store, new Date("2027-01-02T00:00:00Z"))).requests, {});                                  // older than a week
  // Days older than what is kept are dropped on the next write.
  await noteShortSearch(store, { personId: ME, words: ["주말 강의"], country: "KR", got: 0, at: new Date("2027-01-20T00:00:00Z") });
  const body = JSON.parse((await store.readFile("system/found-short-searches.json"))!.body) as { days: Record<string, unknown> };
  assert.deepEqual(Object.keys(body.days), ["2027-01-20"]);
});

test("the member half of the counts: people weighed for, their answers, and runs started by the kind of address", async () => {
  const store = newStore(), other = "00000000-0000-0000-0000-0000000000b2";
  const old = new Date("2026-12-01T00:00:00Z"), at = new Date("2026-12-23T00:00:00Z"), now = new Date("2026-12-24T00:00:00Z");
  await noteWeighed(store, { personId: ME, names: ["000000010000", "000000020000"], runId: "r1", at });
  await answerFound(store, { personId: ME, name: "000000010000", answer: "interested", at });
  await noteWanted(store, { personId: ME, name: "000000010000", from: "post", at });
  await answerFound(store, { personId: other, name: "000000030000", answer: "dismissed", at: old });
  await noteWanted(store, { personId: other, name: "000000040000", from: "elsewhere", at: old });
  const nothingSent = { written_post_address: 0, written_found_address: 0, answered_post_address: 0, answered_found_address: 0, not_delivered: 0 };
  const counted = await foundFunnel(store, now);
  assert.deepEqual(counted.recent, { people_weighed_for: 1, posts_weighed: 2, interested: 1, applied: 0, dismissed: 0, people_answered: 1, wanted_post_address: 1, wanted_found_address: 0, ...nothingSent });
  assert.deepEqual(counted.all, { people_weighed_for: 1, posts_weighed: 2, interested: 1, applied: 0, dismissed: 1, people_answered: 2, wanted_post_address: 1, wanted_found_address: 1, ...nothingSent });
  assert.doesNotMatch(JSON.stringify(counted), new RegExp(`${ME}|${other}`));
  assert.deepEqual(Object.keys(await foundState(store, other)).sort(), ["answers", "wanted", "weighed"]);
});

test("what came of a run for a post is read from the mail thread kept for the address, and counted without naming it", async () => {
  const store = newStore();
  const now = new Date("2026-12-28T00:00:00Z"), at = (hour: number) => new Date(Date.UTC(2026, 11, 26, hour)).toISOString();
  const mail = (address: string, key: string, hour: number, from: GuestMail["from"], delivery?: GuestMail["delivery"]) =>
    addGuestMail(store, guestIdOf(address), { at: at(hour), from, subject: "s", text: "t", messageId: null, key, ...(delivery ? { delivery } : {}) });
  const wanted = (n: number, address: string | undefined, from: "post" | "elsewhere" = "post") =>
    noteWanted(store, { personId: ME, name: foundName(id(n)), from, address, at: new Date(at(10)) });
  await wanted(1, "a@one.test"); await wanted(2, "B@two.test", "elsewhere"); await wanted(3, "c@three.test"); await wanted(4, undefined); await wanted(5, "e@five.test");
  await mail("a@one.test", "old", 8, "harper", "sent"); await mail("a@one.test", "old-reply", 9, "guest");       // before the button was pressed: about something else
  await mail("a@one.test", "m1", 11, "harper", "sent");
  await mail("b@two.test", "m2", 11, "harper", "recorded"); await mail("b@two.test", "r2", 12, "guest");
  await mail("c@three.test", "m3", 11, "harper", "failed");
  const { all, recent } = await foundFunnel(store, now);
  assert.deepEqual([all.wanted_post_address, all.wanted_found_address], [4, 1]);
  assert.deepEqual([all.written_post_address, all.answered_post_address, all.written_found_address, all.answered_found_address, all.not_delivered], [1, 0, 1, 1, 1]);
  assert.deepEqual(recent, all);
  assert.doesNotMatch(JSON.stringify(await foundState(store, ME)), /@|one\.test/);
});
