/**
 * Whether a person can take a piece of found work: what a post asks is read from its listing, what the person shows
 * from their profile, and only a certain "cannot" leaves the post out. With the switch off nothing changes.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import { ableOnly, foundFor, foundName, foundState, noteUnable, noteWeighed, renderFound, type FoundWork } from "./found";
import { FOUND_ABILITY, abilityProfile, ableTo, asksLine, asksOf, degreeShown, leftOut, type AbilityProfile, type FoundAsks } from "./foundAbility";
import { LocalConnectionStore } from "./localStore";
import { setPeopleEmbedder } from "./peopleSearch";

const NOW = new Date("2026-12-24T00:00:00Z");
const ME = "aaaaaaaa-0000-4000-a000-000000000001";
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const newStore = () => new LocalConnectionStore(mkdtempSync(join(tmpdir(), "connections-ability-")));

const asks = (over: Partial<FoundAsks> = {}): FoundAsks => ({ barred: [], languages: [], degree: null, years: null, yearsFrom: null, professions: [], ...over });
const post = (over: Partial<FoundAsks> = {}, where: { countries?: string[]; worldwide?: boolean | null } = {}) => ({ countries: where.countries ?? [], worldwide: where.worldwide ?? null, asks: asks(over) });

/** A data analyst in Seoul: a bachelor's from 2019, working since March 2020. */
const analyst = (over: { experiences?: Array<Record<string, unknown>>; educations?: Array<Record<string, unknown>>; headline?: string; country?: string | null } = {}): AbilityProfile => abilityProfile(
  { headline: over.headline ?? "데이터 분석가", bio: "", location: "Seoul" },
  over.country === undefined ? "KR" : over.country,
  {
    experiences: over.experiences ?? [{ role: "Data analyst", company_name: "Toss", start_date: "2020-03-01", description: "대시보드와 실험 분석" }],
    educations: over.educations ?? [{ school: "연세대학교", degree: "학사", field: "통계학" }],
  },
  NOW,
);

test("what a post asks: read from the listing's fields, its requirement lines and its title", () => {
  const trainer = asksOf({ title: "Japanese Language Expert", extra: { languages: ["English", "Japanese"], min_degree: "Master's", barred: ["cn", "KP", "not a code"] }, must: [] });
  assert.deepEqual(trainer, asks({ languages: ["English", "Japanese"], degree: "master", barred: ["CN", "KP"] }));
  assert.equal(asksOf({ title: "x", extra: { min_degree: "PhD" }, must: [] }).degree, "doctor");
  assert.equal(asksOf({ title: "x", extra: { min_degree: "MD" }, must: [] }).degree, "md");
  assert.equal(asksOf({ title: "x", extra: { min_degree: "Bachelor" }, must: [] }).degree, "bachelor");

  // Years: a field first; 99 is how a board writes "any"; a line under a "preferred" heading is not a requirement.
  assert.deepEqual([asksOf({ title: "x", extra: { career_years_min: 5 }, must: [] }).years, asksOf({ title: "x", extra: { experience: "경력 6년" }, must: ["경력 6년"] }).yearsFrom], [5, "field"]);
  assert.equal(asksOf({ title: "x", extra: { experience: "경력 99년" }, must: [] }).years, null);
  assert.deepEqual([asksOf({ title: "x", extra: {}, must: ["Kubernetes 운영 3년 이상, 인프라 경력 5년 이상"] }).years, asksOf({ title: "x", extra: {}, must: ["5+ years of backend work"] }).years], [3, 5]);
  assert.equal(asksOf({ title: "x", extra: {}, must: ["Java 개발", "(우대 요건)", "금융권 7년 이상"] }).years, null);

  // A profession only where the title names the role in English: a project about nurses is not work for a nurse.
  assert.deepEqual(asksOf({ title: "Nurse Practitioner/Physician Assistant", extra: {}, must: [] }).professions, ["physician", "nurse"]);
  assert.deepEqual(asksOf({ title: "방문간호 간호사 매칭 앱 개발", extra: {}, must: [] }).professions, []);
  assert.deepEqual(asksOf({ title: "Tax Attorney Expert", extra: null, must: [] }).professions, ["attorney"]);
});

test("the level an education row states", () => {
  assert.deepEqual([degreeShown("학사 통계학")?.level, degreeShown("B.S. Computer Science")?.level, degreeShown("Bachelor of Arts")?.level], [2, 2, 2]);
  assert.deepEqual([degreeShown("석사")?.level, degreeShown("M.S.")?.level, degreeShown("MBA")?.level, degreeShown("KAIST 경영대학원")?.level], [3, 3, 3, 3]);
  assert.deepEqual([degreeShown("Ph.D. Physics")?.level, degreeShown("공학박사")?.level], [4, 4]);
  assert.deepEqual([degreeShown("M.D.")?.md, degreeShown("Juris Doctor")?.jd, degreeShown("법학전문대학원")?.jd], [true, true, true]);
  // No level in the row: nothing is known from it.
  assert.deepEqual([degreeShown("Computer Science"), degreeShown("")], [null, null]);
});

test("languages: a post done in a language nothing in the profile points at is a no; English alone never is", () => {
  const me = analyst();
  assert.deepEqual(ableTo(post({ languages: ["English", "Polish"] }), me).why, ["language: done in Polish"]);
  // Living where it is spoken counts. One of several showing is not a no, and not a yes either.
  assert.equal(ableTo(post({ languages: ["English", "Korean"] }), me).verdict, "unknown");   // Korean by country; English not shown
  assert.equal(ableTo(post({ languages: ["Korean"] }), me).verdict, "can");
  assert.deepEqual(ableTo(post({ languages: ["Japanese", "Polish"] }), analyst({ experiences: [{ role: "Analyst", company_name: "Mercari", company_location: "Tokyo", start_date: "2020-03-01" }] })).open, ["language"]);
  assert.equal(ableTo(post({ languages: ["Japanese"] }), analyst({ educations: [{ school: "연세대학교", degree: "학사", field: "일본어" }], headline: "JLPT N1 번역가" })).verdict, "can");
  // English: asked of nearly everyone and written on few profiles.
  assert.deepEqual(ableTo(post({ languages: ["English"] }), me), { verdict: "unknown", why: [], open: ["language"], stated: 1 });
  assert.equal(ableTo(post({ languages: ["English"] }), analyst({ headline: "Data analyst who builds dashboards and runs experiments for product teams" })).verdict, "can");
  // A language this file does not know, or a profile with nothing in it: not known, so shown.
  assert.equal(ableTo(post({ languages: ["Klingon"] }), me).verdict, "unknown");
  assert.equal(ableTo(post({ languages: ["Polish"] }), abilityProfile({ headline: "" }, "KR", { experiences: [], educations: [] }, NOW)).verdict, "unknown");
});

test("degree: a no only when every education row states a level and the highest is below what is asked", () => {
  assert.deepEqual(ableTo(post({ degree: "master" }), analyst()).why, ["degree: asks for a master's degree or higher, the profile shows a bachelor's"]);
  assert.equal(ableTo(post({ degree: "bachelor" }), analyst()).verdict, "can");
  assert.equal(ableTo(post({ degree: "doctor" }), analyst({ educations: [{ school: "KAIST", degree: "Ph.D.", field: "CS" }, { school: "KAIST", degree: "B.S." }] })).verdict, "can");
  // A row without a level may hide a higher degree; no rows at all say nothing.
  assert.deepEqual(ableTo(post({ degree: "master" }), analyst({ educations: [{ school: "연세대학교", degree: "학사" }, { school: "Stanford", degree: "", field: "Computer Science" }] })).open, ["degree"]);
  assert.deepEqual(ableTo(post({ degree: "doctor" }), analyst({ educations: [] })).open, ["degree"]);
  // A medical degree: shown by the degree or by anything medical on the profile.
  assert.equal(ableTo(post({ degree: "md" }), analyst()).verdict, "cannot");
  assert.equal(ableTo(post({ degree: "md" }), analyst({ headline: "내과 전문의", educations: [{ school: "서울대학교", degree: "학사", field: "의학과" }] })).verdict, "can");
});

test("years: counted from the first job to today, with a year of slack", () => {
  const me = analyst();   // 2020-03 to 2026-12: about 6.8 years
  assert.equal(ableTo(post({ years: 7, yearsFrom: "field" }), me).verdict, "can");
  assert.deepEqual(ableTo(post({ years: 10, yearsFrom: "field" }), me).why, ["years: asks for 10, the profile shows about 7"]);
  assert.deepEqual(ableTo(post({ years: 10, yearsFrom: "field" }), analyst({ experiences: [{ role: "Analyst", company_name: "A" }] })).open, ["years"]);
  // The earliest start counts, not the newest job.
  assert.equal(ableTo(post({ years: 10, yearsFrom: "field" }), analyst({ experiences: [{ role: "Lead", start_date: "2024-01-01" }, { role: "Intern", start_date: "2014-07-01" }] })).verdict, "can");
});

test("country and profession; and a post that states nothing is not known", () => {
  const me = analyst();
  assert.deepEqual(ableTo(post({ barred: ["KR", "CN"] }, { worldwide: true }), me).why, ["country: closed to people in KR"]);
  assert.deepEqual(ableTo(post({}, { countries: ["US", "CA"] }), me).why, ["country: open to people in US, CA"]);
  assert.equal(ableTo(post({}, { countries: ["KR"] }), me).verdict, "can");
  assert.deepEqual(ableTo(post({}, { countries: ["US"] }), analyst({ country: null })).open, ["country"]);
  assert.deepEqual(ableTo(post({ professions: ["physician"] }), me).why, ["profession: physician"]);
  assert.equal(ableTo(post({ professions: ["attorney"] }), analyst({ headline: "법무법인 변호사" })).verdict, "can");
  assert.deepEqual(ableTo(post(), me), { verdict: "unknown", why: [], open: [], stated: 0 });
  // Several conditions: each that rules them out is named.
  assert.equal(ableTo(post({ languages: ["German"], degree: "doctor", years: 15, yearsFrom: "field" }), me).why.length, 3);
});

test("what is shown: only a certain no is left out, unless the switch says what is not known is left out too", () => {
  const me = analyst();
  const work = (name: string, over: Partial<FoundAsks> = {}) => ({ name, ...post(over) }) as unknown as FoundWork;
  const left: Array<{ name: string; why: string[] }> = [];
  assert.deepEqual(ableOnly([work("a"), work("b", { languages: ["Polish"] }), work("c", { languages: ["Korean"] })], me, left).map(item => item.name), ["a", "c"]);
  assert.deepEqual(left, [{ name: "b", why: ["language: done in Polish"] }]);
  assert.deepEqual(ableOnly([work("a"), work("b", { languages: ["Polish"] })], null).map(item => item.name), ["a", "b"]);
  FOUND_ABILITY.unknownShown = false;
  try {
    assert.deepEqual(leftOut(ableTo(post(), me)), ["not known: the post states no condition"]);
    assert.deepEqual(leftOut(ableTo(post({ languages: ["English"] }), me)), ["not known: language"]);
    assert.equal(leftOut(ableTo(post({ languages: ["Korean"] }), me)), null);
  } finally {
    FOUND_ABILITY.unknownShown = true;
  }
});

const row = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n), source: `board-${n}`, source_url: `https://board.test/${n}`, canonical_url: null, apply_url: null, stage: "itemized", status: "open",
  title: `Work ${n}`, kind: "freelance", poster_type: "company", poster_name: `Poster ${n}`, summary: null, pay: null, pay_min: null, pay_max: null,
  pay_currency: null, pay_period: null, location_text: null, work_mode: "remote", country_code: null, countries: [], worldwide: true,
  hours_per_week: null, time_slots: [], duration_text: null, deadline: null, deadline_open_ended: null, posted_at: "2026-12-20T03:00:00Z",
  member_view: "apply_link", platform: null, language: "en", requirements: null, role_id: null, extra: {}, ...over,
});

function world(rows: Array<Record<string, unknown>>) {
  const admin = new FakeAdmin({
    talent_users: [{ user_id: ME, name: "Mina Cho", email: "mina@mail.test", headline: "데이터 분석가", location: "Seoul" }],
    talent_setting: [{ user_id: ME, profile_visibility: "open", engagement_types: ["fractional"], blocked_companies: [] }],
    talent_experiences: [{ talent_id: ME, role: "Data analyst", company_name: "Toss", start_date: "2020-03-01", end_date: null, description: "대시보드" }],
    talent_educations: [{ talent_id: ME, school: "연세대학교", degree: "학사", field: "통계학", end_date: "2019-02-01" }],
    talent_location_facets: [{ talent_id: ME, country_code: "KR" }],
    found_posts: rows,
  }, { search_external_roles_v2: () => rows.map((item, index) => ({ ...item, closeness: 0.9 - index * 0.1 })) });
  return admin;
}

/** The same client, with the tables it was asked for written down. */
function counted(admin: FakeAdmin) {
  const reads: string[] = [];
  const client = new Proxy(admin, { get: (target, key) => (key === "from" ? (table: string) => { reads.push(table); return target.from(table); } : Reflect.get(target, key)) });
  return { client: client as unknown as ReturnType<FakeAdmin["asClient"]>, reads };
}

test("for one person: posts they cannot take are not handed over, the next closest take their places, and why is returned", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const rows = [
    row(1, { extra: { languages: ["English", "Polish"] } }),            // no Polish on the profile
    row(2),                                                               // states nothing
    row(3, { extra: { min_degree: "PhD" } }),                            // a bachelor's
    row(4, { title: "Family Physician", extra: {} }),                    // not a physician
    row(5, { extra: { career_years_min: 3, languages: ["Korean"] } }),   // can
    row(6, { extra: { barred: ["KR"] } }),                               // closed to their country
    row(7, { extra: { career_years_min: 12 } }),                         // about seven years
    row(8, { extra: { min_degree: "Bachelor's" } }),                     // can
  ];
  const admin = world(rows);
  const result = await foundFor(admin.asClient(), newStore(), { personId: ME, limit: 5 });
  assert.deepEqual(result.items.map(item => item.title), ["Work 2", "Work 5", "Work 8"]);
  assert.deepEqual(result.left, [
    { name: foundName(id(1)), why: ["language: done in Polish"] },
    { name: foundName(id(3)), why: ["degree: asks for a doctorate, the profile shows a bachelor's"] },
    { name: foundName(id(4)), why: ["profession: physician"] },
    { name: foundName(id(6)), why: ["country: closed to people in KR"] },
    { name: foundName(id(7)), why: ["years: asks for 12, the profile shows about 7"] },
  ]);
  setPeopleEmbedder(null);
});

test("the switch off: the same posts in the same order as before, nothing read for it, no line added to the file", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const rows = [row(1, { extra: { languages: ["English", "Polish"], min_degree: "PhD" } }), row(2), row(3, { extra: { career_years_min: 20, barred: ["KR"] } })];
  FOUND_ABILITY.on = false;
  try {
    const off = counted(world(rows));
    const result = await foundFor(off.client, newStore(), { personId: ME, limit: 5 });
    assert.deepEqual(result.items.map(item => item.title), ["Work 1", "Work 2", "Work 3"]);
    assert.equal(result.left, undefined);
    assert.deepEqual(Object.keys(result).sort(), ["country", "items", "method"]);
    // The full read of jobs and schools is not made: the card's own read of each table is the only one.
    assert.deepEqual([off.reads.filter(table => table === "talent_educations").length, off.reads.filter(table => table === "talent_experiences").length], [1, 1]);
    assert.doesNotMatch(renderFound(result.items[0]), /Its listing states/);
  } finally {
    FOUND_ABILITY.on = true;
  }
  const again = counted(world(rows));
  assert.deepEqual((await foundFor(again.client, newStore(), { personId: ME, limit: 5 })).items.map(item => item.title), ["Work 2"]);
  assert.equal(again.reads.filter(table => table === "talent_educations").length, 2);
  // On, the file Harper reads names what the listing states, in one line; a post that states nothing has no such line.
  const on = await foundFor(world([row(1, { extra: { languages: ["English", "Korean"], min_degree: "Master's", career_years_min: 3 } }), row(2)]).asClient(), newStore(), { personId: ME, limit: 5 });
  assert.match(renderFound(on.items.find(item => item.title === "Work 2")!), /^(?![\s\S]*Its listing states)/);
  assert.equal(asksLine(asks({ languages: ["English", "Korean"], degree: "master", years: 3, yearsFrom: "field", barred: ["CN"] })), "done in English, Korean · a master's degree or higher · 3 or more years of work · closed to people in CN");
  assert.equal(asksLine(asks({ years: 3, yearsFrom: "text", professions: ["physician"] })), "");
  setPeopleEmbedder(null);
});

test("why a post was left out is kept in the person's file, once, beside what was there", async () => {
  const store = newStore();
  await noteWeighed(store, { personId: ME, names: ["aaaaaaaaaaaa"], runId: "run-1", at: NOW });
  const left = [{ name: "bbbbbbbbbbbb", why: ["language: done in Polish"] }, { name: "not a name", why: ["x"] }];
  assert.equal(await noteUnable(store, { personId: ME, left, at: NOW }), true);
  assert.equal(await noteUnable(store, { personId: ME, left, at: new Date(NOW.getTime() + 1000) }), false);   // nothing new: nothing written
  const state = await foundState(store, ME);
  assert.deepEqual(state.unable, { bbbbbbbbbbbb: { at: NOW.toISOString(), why: ["language: done in Polish"] } });
  assert.deepEqual(Object.keys(state.weighed), ["aaaaaaaaaaaa"]);
  // A later write of another kind keeps it.
  await noteWeighed(store, { personId: ME, names: ["cccccccccccc"], runId: "run-2", at: NOW });
  assert.deepEqual(Object.keys((await foundState(store, ME)).unable ?? {}), ["bbbbbbbbbbbb"]);
  // Changed reasons are written again.
  assert.equal(await noteUnable(store, { personId: ME, left: [{ name: "bbbbbbbbbbbb", why: ["degree: asks for a doctorate, the profile shows a bachelor's"] }], at: NOW }), true);
});
