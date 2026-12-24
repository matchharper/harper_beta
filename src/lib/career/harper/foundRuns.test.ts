import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { FakeAdmin } from "@/lib/career/workspace/testSupport";
import { postedAddress, type FoundWork } from "@/lib/connections/found";
import type { ConnectionRunPayload } from "@/lib/connections/types";
import { describeWanted, setWantedStart, startWantedRun } from "./foundRuns";

const ME = "00000000-0000-4000-8000-0000000000aa";
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: "초기 스타트업 파트타임 마케터", kind: "part_time", poster_type: "company", poster_name: "Seed Co", summary: null,
  pay: null, pay_min: null, pay_max: null, pay_currency: null, pay_period: null, location_text: null, work_mode: "remote", country_code: "KR",
  countries: ["KR"], worldwide: false, hours_per_week: null, time_slots: [], duration_text: null, deadline: null, deadline_open_ended: null,
  posted_at: "2026-12-22T03:00:00Z", member_view: "interest", contact_route: "posted_email", platform: null,
  apply_url: null, source_url: `https://board.test/${id}`, canonical_url: `https://board.test/${id}`, language: "ko", requirements: null,
  role_id: null, source: "post_search", extra: {}, status: "open", stage: "itemized", ...over,
});
const A = "00000001-0000-4000-8000-000000000001", B = "00000002-0000-4000-8000-000000000002", C = "00000003-0000-4000-8000-000000000003";
const admin = () => new FakeAdmin({
  found_posts: [row(A), row(B, { contact_route: "found_email" }), row(C, { member_view: "apply_link", contact_route: "platform", apply_url: "https://board.test/c" })],
  found_post_contacts: [
    { post_id: A, kind: "email", value: "hiring@seed.test", origin: "in_post", purpose: "recruiting" },
    { post_id: A, kind: "email", value: "jobs@seed.test", origin: "in_post", purpose: "apply" },
    { post_id: A, kind: "email", value: "press@seed.test", origin: "in_post", purpose: "other" },
    { post_id: B, kind: "email", value: "ceo@found.test", origin: "found", purpose: "recruiting" },
  ],
}) as any;

afterEach(() => setWantedStart(null));

test("wanting a post that gives an address starts one run that is told the situation and the address", async () => {
  const started: Array<{ personId: string; payload: ConnectionRunPayload; dedupeKey: string }> = [];
  setWantedStart(async (_admin, args) => { started.push(args); return true; });
  assert.equal(await startWantedRun(admin(), { personId: ME, name: "found/000000010000.md" }), true);
  assert.equal(started.length, 1);
  const { payload, dedupeKey } = started[0];
  assert.equal(dedupeKey, `career-found-wanted:${ME}:000000010000`);
  assert.deepEqual([payload.kind, payload.side, payload.requestId, payload.theirWord, payload.category], ["found_wanted", "category", "", true, undefined]);
  assert.deepEqual(payload.refs, ["found/000000010000.md"]);
  assert.match(payload.facts.join("\n"), /jobs@seed\.test/);                       // the address given for applying, before the hiring one
  assert.doesNotMatch(payload.facts.join("\n"), /press@seed\.test|hiring@seed\.test/);
  assert.match(payload.facts.join("\n"), /not on Harper/);
  // How it is written to comes with the address: with the address alone a real model used the person's own Gmail (2026-12-24).
  assert.match(payload.facts.join("\n"), /yourself, as Harper: that is a request of this person's \(requests\/<name>\/\)/);
  assert.match(payload.facts.join("\n"), /no mail account of this person's is used/);
  assert.match(payload.facts.join("\n"), /set_request with asking, in the reply to their yes/);
});

test("an address found elsewhere starts a run that is told it was not in the post; nothing starts without any address, or for a post that is gone", async () => {
  const started: Array<{ payload: ConnectionRunPayload }> = [];
  setWantedStart(async (_admin, args) => { started.push(args); return true; });
  assert.equal(await startWantedRun(admin(), { personId: ME, name: "000000020000" }), true);      // the address was found elsewhere
  assert.match(started[0].payload.facts.join("\n"), /gives no address\. This one was found elsewhere.*ceo@found\.test/);
  assert.equal(await startWantedRun(admin(), { personId: ME, name: "000000030000" }), false);     // applied for where it was posted
  assert.equal(await startWantedRun(admin(), { personId: ME, name: "ffffffffffff" }), false);
  assert.equal(started.length, 1);
  assert.equal(await postedAddress(admin(), { id: C, address: false }), null);
  assert.equal(await postedAddress(admin(), { id: B, address: true }), null);                     // not an address the post gives
});

test("the run is told what was pressed, not what to write", () => {
  const item = { id: A, name: "000000010000", title: "파트타임 마케터", poster: "Seed Co", kind: "part_time", pay: null, countries: ["KR"], worldwide: false, workMode: "remote", place: null } as unknown as FoundWork;
  const payload = describeWanted(item, "jobs@seed.test");
  assert.match(payload.summary, /pressed "interested" on found\/000000010000\.md/);
  assert.equal(payload.facts.some(fact => /you should|write to them|send/i.test(fact)), false);
});

test("what Harper has since learned of the poster is told with the press, for a post already on their page", () => {
  const item = { id: A, name: "000000010000", title: "파트타임 마케터", poster: "Seed Co", kind: "part_time", pay: null, countries: ["KR"], worldwide: false, workMode: "remote", place: null } as unknown as FoundWork;
  assert.match(describeWanted(item, "jobs@seed.test", "post", "filled").facts.join("\n"), /since written to Harper that the place is taken/);
  assert.match(describeWanted(item, "jobs@seed.test", "post", "stopped").facts.join("\n"), /nothing can be sent to this address/);
  assert.deepEqual(describeWanted(item, "jobs@seed.test", "post", "waiting").facts, describeWanted(item, "jobs@seed.test").facts);
});
