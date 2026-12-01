import assert from "node:assert/strict";
import test from "node:test";
import { CUSTOMER_LANE, byQueueOrder, laneOf, queueRank } from "./channels";
import {
  CUSTOMER_PASS_RATE_MIN, CUSTOMER_PASS_RATE_PRIOR, CUSTOMER_PROFILE_SOURCE, CUSTOMER_PULL_MAX, CUSTOMER_ROLE_GROUP, DEFAULT_CUSTOMER_ROLES,
  KOREA_OR_OPEN_PATTERN, customerProfileIntakeLeft, isCustomerProfilePerson,
  assignPoolToRoles, cleanPhrases, customerPassRate, customerPullSize, customerRoleQuery, customerRoleRoom, customerRoleSendRoom,
  customerRolesOn, customerScreenSystem, customerScreenUser, isCustomerRolePerson, mayWorkInKorea, normalizeCustomerRoleSettings,
  phraseScore, readScreenGrades, takeScreened,
} from "./customerRoles";

const A = "11111111-2222-4333-8444-555555555555";
const B = "66666666-7777-4888-9999-aaaaaaaaaaaa";

test("customer Roles' settings: off with 20 a day by default, cleaned when saved", () => {
  assert.deepEqual(normalizeCustomerRoleSettings(undefined), DEFAULT_CUSTOMER_ROLES);
  assert.deepEqual(normalizeCustomerRoleSettings({ enabled: true, dailyMax: "25", roleIds: [A.toUpperCase(), A, "not-a-uuid", 3, B] }),
    { enabled: true, dailyMax: 25, roleIds: [A, B], profileDailyMax: 5 });
  // The LinkedIn profile path: 5 a day when a save has none (12/1), within 0-50.
  assert.equal(normalizeCustomerRoleSettings({ profileDailyMax: 0 }).profileDailyMax, 0);
  assert.equal(normalizeCustomerRoleSettings({ profileDailyMax: "7" }).profileDailyMax, 7);
  assert.equal(normalizeCustomerRoleSettings({ profileDailyMax: 99 }).profileDailyMax, 50);
  assert.equal(normalizeCustomerRoleSettings({ dailyMax: 500 }).dailyMax, 100);
  assert.equal(normalizeCustomerRoleSettings({ dailyMax: -3 }).dailyMax, 0);
  assert.equal(normalizeCustomerRoleSettings({ dailyMax: "x" }).dailyMax, 20);
  // Only a real true turns it on.
  assert.equal(normalizeCustomerRoleSettings({ enabled: "true" }).enabled, false);
});

test("customer Roles' rooms: QUEUE_DAYS of the daily max to work on, the daily max to send; none while off", () => {
  const on = { enabled: true, dailyMax: 20, roleIds: [A], profileDailyMax: 5 };
  assert.equal(customerRolesOn(on), true);
  assert.equal(customerRoleRoom(on, 12, 2), 28);
  assert.equal(customerRoleRoom(on, 50, 2), 0);
  assert.equal(customerRoleSendRoom(on, 7), 13);
  assert.equal(customerRoleSendRoom(on, 25), 0);
  for (const off of [{ ...on, enabled: false }, { ...on, roleIds: [] }, { ...on, dailyMax: 0 }]) {
    assert.equal(customerRolesOn(off), false);
    assert.equal(customerRoleRoom(off, 0, 2), 0);
    assert.equal(customerRoleSendRoom(off, 0), 0);
  }
});

test("a customer Role person: by the search that found them, in their own lane, first among first mails", () => {
  assert.equal(isCustomerRolePerson({ searchGroup: CUSTOMER_ROLE_GROUP }), true);
  assert.equal(isCustomerRolePerson({ searchGroup: null }), false);
  // Found in the purchased DB: the lane is theirs, the channel stays the DB's.
  assert.equal(laneOf({ source: "db", method: "db", searchGroup: CUSTOMER_ROLE_GROUP }), CUSTOMER_LANE);
  assert.equal(laneOf({ source: "db", method: "db", searchGroup: null }), "db");
  assert.equal(queueRank({ channel: CUSTOMER_LANE, signalAt: null }), -1);
  const at = "2026-11-30T00:00:00.000Z";
  const queue = [
    { channel: "job" as const, signalAt: "2026-11-30T01:00:00.000Z", updatedAt: at },
    { channel: "db" as const, signalAt: null, updatedAt: at },
    { channel: CUSTOMER_LANE, signalAt: null, updatedAt: at },
  ].sort(byQueueOrder);
  assert.deepEqual(queue.map((item) => item.channel), [CUSTOMER_LANE, "job", "db"]);
  assert.equal(customerRoleQuery({ companyName: "Customer A", title: "Forward Deployed Engineer" }), "Customer A · Forward Deployed Engineer");
});

test("a Role's words: plain, unique, no LIKE wildcards, 12 at most", () => {
  assert.deepEqual(cleanPhrases([" Solutions  Engineer ", "solutions engineer", "a", "100%_off\\", "기술 영업", 3, "x".repeat(41)]),
    ["Solutions Engineer", "100 off", "기술 영업"]);
  assert.equal(cleanPhrases(Array.from({ length: 20 }, (_, index) => `phrase ${index}`)).length, 12);
  assert.deepEqual(cleanPhrases("not a list"), []);
});

test("who goes in for which Role: best first, in turns across the Roles, each person once", () => {
  const rows = [
    { id: "1", headline: "Solutions Engineer at X", summary: "pre-sales", updatedAt: "2026-11-01" },
    { id: "2", headline: "Backend engineer", summary: "LLM agents, solutions engineer before", updatedAt: "2026-11-20" },
    { id: "3", headline: "Enterprise Account Executive", summary: "B2B 영업", updatedAt: "2026-10-01" },
    { id: "4", headline: "Designer", summary: "brand", updatedAt: "2026-11-25" },
    { id: "5", headline: "Account Executive", summary: null, updatedAt: "2026-11-29" },
  ];
  assert.equal(phraseScore(rows[0], ["solutions engineer", "pre-sales"]), 3);
  const roles = [
    { roleId: "se", phrases: ["solutions engineer", "pre-sales"] },
    { roleId: "ae", phrases: ["account executive", "B2B 영업"] },
    { roleId: "none", phrases: [] },
  ];
  assert.deepEqual(assignPoolToRoles(rows, roles, 10), [
    { rowId: "1", roleId: "se" }, { rowId: "3", roleId: "ae" }, { rowId: "2", roleId: "se" }, { rowId: "5", roleId: "ae" },
  ]);
  assert.deepEqual(assignPoolToRoles(rows, roles, 2), [{ rowId: "1", roleId: "se" }, { rowId: "3", roleId: "ae" }]);
  // A person both Roles want goes in once, for the Role whose turn came first.
  const both = [{ id: "9", headline: "Solutions Engineer / Account Executive", summary: null, updatedAt: null }];
  assert.deepEqual(assignPoolToRoles(both, roles, 5), [{ rowId: "9", roleId: "se" }]);
  assert.deepEqual(assignPoolToRoles(rows, roles, 0), []);
});

test("the pull keeps people who may work in Korea: in Korea, KR, no country, or not said", () => {
  for (const place of [
    "Seoul, South Korea", "Republic of Korea.", "Gyeonggi, South Korea", "Seongnam, Gyeonggi", "서울특별시", "판교", "", null, "  ",
    "Kyonggi-do", "Pusan", "경상남도 창원시", "충청남도 천안시", "전라북도 전주시", "제주특별자치도", "강원도 춘천시", "KR", "Seoul, KR",
    "Remote", "Asia", "APAC", "Worldwide",
  ]) {
    assert.equal(mayWorkInKorea(place), true, String(place));
  }
  for (const place of ["San Francisco Bay Area", "Commerce, Texas, United States", "Singapore", "Nuremberg, Bavaria, Germany", "Krakow, Poland"]) {
    assert.equal(mayWorkInKorea(place), false, place);
  }
  // The same pattern goes to Postgres (~*): words and groups only.
  assert.ok(!KOREA_OR_OPEN_PATTERN.includes("\\b"));
});

test("the pass rate starts at the prior, follows the outcomes and never drops below the floor", () => {
  assert.equal(customerPassRate({ fits: 0, decided: 0 }), CUSTOMER_PASS_RATE_PRIOR);
  // 11/30~12/1: 24 fits of 63 decided.
  assert.ok(Math.abs(customerPassRate({ fits: 24, decided: 63 }) - 25 / 65) < 1e-9);
  assert.equal(customerPassRate({ fits: 0, decided: 100 }), CUSTOMER_PASS_RATE_MIN);
  assert.equal(customerPassRate({ fits: 50, decided: 50 }), 1 - (1 - CUSTOMER_PASS_RATE_PRIOR) * 2 / 52);
});

test("a pull puts in the room divided by the pass rate, at most the larger of the room and the cap", () => {
  assert.equal(customerPullSize(0, 0.4), 0);
  assert.equal(customerPullSize(10, 1), 10);
  assert.equal(customerPullSize(10, 0.4), 25);
  assert.equal(customerPullSize(10, 0.1), 40); // the floor (0.25): at most 4x the room
  assert.equal(customerPullSize(40, 0.25), CUSTOMER_PULL_MAX);
  assert.equal(customerPullSize(10, Number.NaN), 20); // no rate: the prior
  // A large daily max: the room itself always fits.
  assert.equal(customerPullSize(200, 1), 200);
  assert.equal(customerPullSize(200, 0.25), 200);
});

test("the screen reads the grader's points and grades by short ids; a missing grade is none", () => {
  const system = customerScreenSystem(["1. Role family: x", "2. Level: y"]);
  assert.ok(system.includes("1. Role family: x") && system.includes("2. Level: y"));
  const people = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const grades = readScreenGrades(people, { people: [
    { id: "p1", grade: "unsure" }, { id: "P2", grade: "good" }, { id: "p3", grade: "poor" }, { id: "p9", grade: "good" }, { id: "p2", grade: "poor" },
  ] });
  // d was not returned; p9 is no one; the first answer for p2 counts.
  assert.deepEqual([...grades], [["a", "unsure"], ["b", "good"], ["c", "poor"]]);
  const user = customerScreenUser({ title: "FDE", companyName: "고객사 A", location: "Seoul", text: "Seniority: Mid-Senior\nBuilds agents." }, [
    { id: "x", headline: "ML Engineer", location: null, summary: "builds things", jobs: ["ML Engineer @ 회사 (2022-01 – now)"] },
    { id: "y", headline: null, location: "Seoul", summary: null, jobs: [] },
  ]);
  assert.ok(user.includes("id: p1") && user.includes("id: p2") && user.includes("location: not given") && user.includes("FDE · 고객사 A (Seoul)"));
  assert.ok(user.includes("latest jobs: ML Engineer @ 회사 (2022-01 – now)") && user.includes("latest jobs: not given"));
  assert.ok(user.includes("Seniority: Mid-Senior") && !user.includes("id: x"));
});

test("after the screen: every Role's good first in turns, then unsure (ungraded too), the poor apart", () => {
  const a = { ids: ["a1", "a2", "a3", "a4"], grades: new Map([["a1", "unsure"], ["a2", "good"], ["a3", "poor"]] as const) };
  const b = { ids: ["b1", "b2", "b3"], grades: new Map([["b1", "good"], ["b2", "good"], ["b3", "unsure"]] as const) };
  // a4 has no grade (its batch failed): unsure.
  assert.deepEqual(takeScreened([a, b], 10), { keep: ["a2", "b1", "b2", "a1", "b3", "a4"], poor: ["a3"] });
  assert.deepEqual(takeScreened([a, b], 2).keep, ["a2", "b1"]);
  assert.deepEqual(takeScreened([a, b], 4).keep, ["a2", "b1", "b2", "a1"]);
  assert.deepEqual(takeScreened([a, b], 0), { keep: [], poor: ["a3"] });
  assert.deepEqual(takeScreened([], 5), { keep: [], poor: [] });
});

test("the LinkedIn profile path: its people, and its intake a day (2.5 people a mail), none while off", () => {
  assert.equal(isCustomerProfilePerson({ source: CUSTOMER_PROFILE_SOURCE, searchGroup: CUSTOMER_ROLE_GROUP }), true);
  assert.equal(isCustomerProfilePerson({ source: CUSTOMER_PROFILE_SOURCE, searchGroup: null }), false);
  assert.equal(isCustomerProfilePerson({ source: "db", searchGroup: CUSTOMER_ROLE_GROUP }), false);
  const on = { enabled: true, dailyMax: 20, roleIds: [A], profileDailyMax: 5 };
  assert.equal(customerProfileIntakeLeft(on, 0), 13);
  assert.equal(customerProfileIntakeLeft(on, 10), 3);
  assert.equal(customerProfileIntakeLeft(on, 20), 0);
  assert.equal(customerProfileIntakeLeft({ ...on, profileDailyMax: 0 }, 0), 0);
  assert.equal(customerProfileIntakeLeft({ ...on, enabled: false }, 0), 0);
  assert.equal(customerProfileIntakeLeft({ ...on, roleIds: [] }, 0), 0);
});
