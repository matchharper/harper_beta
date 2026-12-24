/** Whoever posted a piece of found work told Harper it is taken, or not to write again: the next person is not handed that post. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import { deleteFoundState, foundFor, foundName, foundState, noteHanded } from "./found";
import { posterStandings, saysFilled, shownToOthers, standingOf } from "./foundPosters";
import { addGuestMail, guestFor, stopGuest, type GuestMail } from "./guests";
import { LocalConnectionStore } from "./localStore";
import { setPeopleEmbedder } from "./peopleSearch";
import { answerAsk, askPeople, makeRequest, requestFile, startLooking } from "./requests";

const ME = "aaaaaaaa-0000-4000-a000-000000000001";
const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const mail = (over: Partial<GuestMail>): GuestMail => ({ at: "2026-12-24T03:00:00.000Z", from: "guest", subject: "Re:", text: "", messageId: null, key: Math.random().toString(36), ...over });

test("a mail that says the place is taken, and ones that do not", () => {
  for (const text of ["Thanks for reaching out, but we filled this last week.", "The position has been filled, sorry!", "We're no longer hiring for this.", "We already found someone. Best, J",
    "안녕하세요, 이미 구했습니다. 감사합니다.", "채용이 마감되었어요.", "지난주에 뽑았어요", "모집은 종료됐습니다", "아쉽지만 자리가 찼어요."]) assert.ok(saysFilled(text), text);
  for (const text of ["네, 관심 있습니다. 목요일 오후에 통화하고 싶어요.", "아직 못 구했어요. 소개해 주세요.", "We haven't filled this yet, so yes please.", "Is she still looking? We are open to it.", "이 분은 저희와 맞지 않는 것 같아요.",
    "정산 제품을 만들어 보신 기간이 몇 년인가요?", "Could she fill in this form?", "Not a fit, thanks.", "좋아요.\n> 이미 구했으면 편하게 넘어가셔도 괜찮습니다."]) assert.ok(!saysFilled(text), text);
});

test("where a poster stands by their thread", () => {
  const sent = mail({ from: "harper", delivery: "sent", text: "Hi" }), failed = mail({ from: "harper", delivery: "failed", text: "Hi" });
  assert.equal(standingOf({ stoppedAt: null }, [sent, mail({ text: "It has been filled." })], "2026-12-20T03:00:00+00:00"), "filled");
  assert.equal(standingOf({ stoppedAt: null }, [sent, mail({ text: "It has been filled." })], "2026-12-25T03:00:00+00:00"), null, "that was about an earlier post");
  assert.equal(standingOf({ stoppedAt: "2026-12-24T03:00:00Z" }, [sent], null), "stopped");
  assert.equal(standingOf({ stoppedAt: null }, [failed], null), "dead");
  assert.equal(standingOf({ stoppedAt: null }, [failed, sent], null), null);
  assert.equal(standingOf({ stoppedAt: null }, [], null), null, "written to by nobody yet");
});

const row = (n: number) => ({
  id: id(n), source: "abroad_search", source_url: `https://x.test/${n}`, canonical_url: null, apply_url: null, stage: "itemized", status: "open", title: `Work ${n}`, kind: "freelance",
  poster_type: "company", poster_name: `Poster ${n}`, summary: null, pay: null, pay_min: null, pay_max: null, pay_currency: null, pay_period: null, location_text: null, work_mode: "remote",
  country_code: "KR", countries: [], worldwide: null, hours_per_week: null, time_slots: [], duration_text: null, deadline: null, deadline_open_ended: null, posted_at: "2026-12-20T03:00:00Z",
  member_view: "interest", contact_route: "posted_email", platform: "LinkedIn", language: "ko", requirements: null, role_id: null, extra: {},
});

test("the next post takes the place of one whose poster is past asking, and a poster nobody wrote to costs nothing", async () => {
  setPeopleEmbedder(async texts => texts.map(() => [1, 0, 0, 0]));
  const rows = [1, 2, 3, 4, 5, 6].map(row);
  const admin = new FakeAdmin({
    talent_users: [{ user_id: ME, name: "Mina Cho", email: "mina@mail.test", headline: "Data analyst", location: "Seoul" }], talent_setting: [], talent_experiences: [], talent_educations: [],
    talent_location_facets: [{ talent_id: ME, country_code: "kr" }], found_posts: rows,
    found_post_contacts: rows.map((item, index) => ({ post_id: item.id, kind: "email", value: `p${index + 1}@post.test`, purpose: "apply", origin: "in_post" })),
  }, { search_external_roles_v2: () => rows.map((item, index) => ({ ...item, closeness: 0.9 - index * 0.1 })) }).asClient();
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "found-posters-")));
  const names = async () => (await foundFor(admin, store, { personId: ME, limit: 3 })).items.map(item => item.title);
  assert.deepEqual(await names(), ["Work 1", "Work 2", "Work 3"]);

  const first = await guestFor(store, { email: "p1@post.test", addedBy: null });
  await addGuestMail(store, first.id, mail({ from: "harper", delivery: "sent", text: "소개해 드려요", key: "a" }));
  assert.deepEqual(await names(), ["Work 1", "Work 2", "Work 3"], "written to, no answer yet");
  await addGuestMail(store, first.id, mail({ text: "감사하지만 이미 구했습니다.", key: "b" }));
  await stopGuest(store, await guestFor(store, { email: "p3@post.test", addedBy: null }));
  const fourth = await guestFor(store, { email: "p4@post.test", addedBy: null });
  await addGuestMail(store, fourth.id, mail({ from: "harper", delivery: "failed", text: "소개해 드려요", key: "c" }));
  assert.deepEqual(await names(), ["Work 2", "Work 5", "Work 6"]);
});

test("a poster with enough people waiting for an answer is left alone, where that is turned on", async () => {
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "found-posters-")));
  const guest = await guestFor(store, { email: "p1@post.test", addedBy: null });
  const items = [{ id: id(1), name: foundName(id(1)), postedAt: null, address: guest.email }];
  const standing = async (over: { unasked?: boolean; waiting?: number; now?: Date }) => (await posterStandings({} as never, store, items, { personId: ME, unasked: true, waiting: 2, ...over })).get(id(1));
  const introduce = async (n: number) => {
    const actorId = `bbbbbbbb-0000-4000-a000-00000000000${n}`;
    const request = await makeRequest(store, { home: { kind: "person", id: actorId }, actorId, slug: `post-${n}` });
    await store.writeFile(requestFile(request.id, "SHARE.md"), "Someone for your post.", null, actorId);
    await startLooking(store, { requestId: request.id, reach: "asked", actorId, byPerson: true });
    await askPeople(store, { requestId: request.id, actorId, people: [{ personId: guest.id, why: "They posted it." }], mayReach: async () => null });
    return request.id;
  };
  await introduce(1);
  assert.equal(await standing({}), undefined);
  const second = await introduce(2);
  assert.equal(await standing({}), "waiting");
  assert.equal(await standing({ unasked: false }), undefined, "what Harper searched for is answered as asked");
  assert.equal(await standing({ waiting: 0 }), undefined);
  assert.equal(await standing({ now: new Date(Date.now() + 15 * 86_400_000) }), undefined, "two weeks on, nobody waits any more");
  await answerAsk(store, { requestId: second, personId: guest.id, answer: "yes", by: "person", note: "" });
  assert.equal(await standing({}), undefined, "they answered one");
});

test("to how many people a post was handed is counted by post, clears itself, and leaves with the person", async () => {
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "found-posters-")));
  const people = [2, 3, 4].map(n => `bbbbbbbb-0000-4000-a000-00000000000${n}`), name = foundName(id(1));
  const at = (day: number) => new Date(Date.UTC(2026, 11, day));
  await Promise.all(people.map(personId => noteHanded(store, { personId, items: [{ name, address: true }, { name: foundName(id(2)), address: false }], at: at(1) })));
  assert.equal(await shownToOthers(store, name, ME, at(2)), 3);
  assert.equal(await shownToOthers(store, name, people[0], at(2)), 2, "this person is not one of the others");
  assert.equal(await shownToOthers(store, foundName(id(2)), ME, at(2)), 0, "nobody is written to for a post without an address");
  const standing = async (over: object) => (await posterStandings({} as never, store, [{ id: id(1), name, postedAt: null, address: "p1@post.test" }], { personId: ME, unasked: true, now: at(2), ...over })).get(id(1));
  assert.deepEqual([await standing({ shownTo: 3 }), await standing({ shownTo: 4 }), await standing({}), await standing({ shownTo: 3, unasked: false })], ["shown", undefined, undefined, undefined]);

  await noteHanded(store, { personId: people[0], items: [{ name: foundName(id(3)), address: true }], at: new Date(at(1).getTime() + 31 * 86_400_000) });
  assert.deepEqual(Object.keys((await foundState(store, people[0])).handed ?? {}), [foundName(id(3))]);
  assert.equal((await store.listFiles(`found-shown/${name}/`)).length, 2);
  await deleteFoundState(store, people[1]);
  assert.equal((await store.listFiles(`found-shown/${name}/`)).length, 1);
});
