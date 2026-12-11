import assert from "node:assert/strict";
import test from "node:test";
import {
  OFFICIAL_JOBS_ONESCREEN_ROLLOUT,
  decideOfficialJobsOneScreenScope,
  isOfficialJobsOneScreenSimilarKind,
  officialJobsOneScreenButton,
  type OfficialJobsOneScreenRollout,
} from "./oneScreen";
import { classifyOfficialJobLinkedRole } from "./visibility";
import { isPreparedPostingApplicable, pickEntrySimilarPlaces } from "./preparedRoles";

const off: OfficialJobsOneScreenRollout = {
  allRolePostings: false,
  bundlePostings: false,
  closedRoleCard: false,
};

test("12/10: every /jobs posting takes the card, an alias's and an anonymous Role's included", () => {
  assert.equal(OFFICIAL_JOBS_ONESCREEN_ROLLOUT.allRolePostings, true);
  assert.equal(OFFICIAL_JOBS_ONESCREEN_ROLLOUT.bundlePostings, true);
  assert.equal(OFFICIAL_JOBS_ONESCREEN_ROLLOUT.closedRoleCard, true);
  // Nothing goes to a company from the card, so the posting's name no longer matters (an alias, an anonymous Role),
  // and no workspace splits its visitors any more (the one-screen A/B ended 12/10).
  for (const linkedRole of [
    { workspaceId: "other", open: true },
    { workspaceId: "other", open: true, isAnonymous: true },
    { workspaceId: "a9a8ba6e-7db1-4247-992f-7672cbf91286", open: true, status: "active" },
    { workspaceId: null, open: true },
  ]) {
    assert.deepEqual(decideOfficialJobsOneScreenScope({ roleId: "r", linkedRole }), { kind: "role" });
  }
  assert.deepEqual(decideOfficialJobsOneScreenScope({ roleId: null, linkedRole: null }), { kind: "bundle" });
});

test("a paused Role's posting saves similar roles, as a closed one's (Shaun 12/10)", () => {
  assert.deepEqual(
    decideOfficialJobsOneScreenScope({ roleId: "r", linkedRole: { workspaceId: "other", open: true, status: "paused" } }),
    { kind: "paused" }
  );
  assert.deepEqual(
    decideOfficialJobsOneScreenScope({ roleId: "r", linkedRole: { workspaceId: "other", open: false } }),
    { kind: "closed" }
  );
  assert.equal(decideOfficialJobsOneScreenScope({ roleId: "r", linkedRole: null }), null);
  assert.equal(isOfficialJobsOneScreenSimilarKind("role"), false);
  for (const kind of ["bundle", "paused", "closed"] as const) assert.equal(isOfficialJobsOneScreenSimilarKind(kind), true);
});

test("a kind switched off shows no card, and its posting keeps the page's own buttons", () => {
  for (const linkedRole of [
    { workspaceId: "other", open: true },
    { workspaceId: "other", open: false },
    { workspaceId: "other", open: true, status: "paused" },
  ]) {
    assert.equal(decideOfficialJobsOneScreenScope({ roleId: "r", linkedRole, rollout: off }), null, JSON.stringify(linkedRole));
  }
  assert.equal(decideOfficialJobsOneScreenScope({ roleId: null, linkedRole: null, rollout: off }), null);
});

test("the card and the page's other buttons take the same words for each posting", () => {
  assert.equal(officialJobsOneScreenButton("role", null), "role");
  // A 1:1 posting's words do not depend on a similar-roles count.
  assert.equal(officialJobsOneScreenButton("role", 0), "role");
  for (const kind of ["bundle", "paused", "closed"] as const) {
    assert.equal(officialJobsOneScreenButton(kind, 3), "similar");
    // A failed count reads as some ready, as the card does.
    assert.equal(officialJobsOneScreenButton(kind, null), "similar");
    assert.equal(officialJobsOneScreenButton(kind, 0), "noSimilar");
  }
});

test("a sign-up saves three similar roles: Harper-connected first, then public postings Harper can apply to", () => {
  const prepared = {
    preparedAt: "2026-12-10T00:00:00Z",
    harperRoles: [
      { roleId: "h1", companyName: "Northfield", roleTitle: "Backend", reason: "same stack" },
      { roleId: "h2", companyName: "Northfield", roleTitle: "Platform", reason: "same team" },
    ],
    publicPostings: [
      { roleId: "p1", companyName: "Remember Co", roleTitle: "Backend", location: null, url: "https://career.rememberapp.co.kr/job/1" },
      { roleId: "p2", companyName: "Toss", roleTitle: "Server", location: null, url: "https://toss.im/career/job-detail?job_id=2" },
      { roleId: "p3", companyName: "Wanted Co", roleTitle: "Backend", location: null, url: "https://www.wanted.co.kr/wd/3" },
      { roleId: "p4", companyName: "Lumen", roleTitle: "API", location: null, url: "https://jobs.ashbyhq.com/lumen/4" },
      { roleId: "p5", companyName: "Arcline", roleTitle: "Infra", location: null, url: "https://boards.greenhouse.io/arcline/5" },
    ],
  };
  // One per company (Northfield once), login job boards left out, three in all.
  assert.deepEqual(pickEntrySimilarPlaces(prepared).map((place) => place.roleId), ["h1", "p2", "p4"]);
  assert.equal(pickEntrySimilarPlaces(prepared)[0].harper, true);
  assert.equal(pickEntrySimilarPlaces(prepared)[1].harper, false);
  assert.deepEqual(pickEntrySimilarPlaces(null), []);
  assert.deepEqual(pickEntrySimilarPlaces({ ...prepared, harperRoles: [], publicPostings: [prepared.publicPostings[0]] }), []);
  // A Harper Role whose hiring the company paused is not saved: the card treats it as taking no application.
  const paused = { ...prepared, harperRoles: [{ ...prepared.harperRoles[0], paused: true as const }, prepared.harperRoles[1]] };
  assert.deepEqual(pickEntrySimilarPlaces(paused).map((place) => place.roleId), ["h2", "p2", "p4"]);
  assert.equal(isPreparedPostingApplicable("https://kr.linkedin.com/jobs/view/1"), false);
  assert.equal(isPreparedPostingApplicable("https://jumpit.saramin.co.kr/position/1"), false);
  assert.equal(isPreparedPostingApplicable("https://jobs.lever.co/acme/1"), true);
  assert.equal(isPreparedPostingApplicable(null), false);
});

test("a closed role is told apart from a hidden one", () => {
  const role = {
    role_id: "r",
    source_type: "internal",
    status: "active",
    is_expired: false,
    expires_at: null,
    information: {},
  };
  const promoted = { role_id: "r", is_promote: true };
  assert.equal(classifyOfficialJobLinkedRole(role, promoted), "public");
  assert.equal(classifyOfficialJobLinkedRole({ ...role, status: "paused" }, promoted), "public");
  assert.equal(classifyOfficialJobLinkedRole({ ...role, status: "ended" }, promoted), "closed");
  assert.equal(classifyOfficialJobLinkedRole({ ...role, is_expired: true }, promoted), "closed");
  assert.equal(
    classifyOfficialJobLinkedRole({ ...role, expires_at: "2000-01-01T00:00:00Z" }, promoted),
    "closed"
  );
  assert.equal(classifyOfficialJobLinkedRole(role, { ...promoted, is_promote: false }), "hidden");
  // A role that was never public does not become a closed card when it ends.
  assert.equal(
    classifyOfficialJobLinkedRole({ ...role, status: "ended" }, { ...promoted, is_promote: false }),
    "hidden"
  );
  assert.equal(classifyOfficialJobLinkedRole({ ...role, status: "ended" }, undefined), "hidden");
  assert.equal(classifyOfficialJobLinkedRole(role, undefined), "hidden");
  assert.equal(
    classifyOfficialJobLinkedRole({ ...role, information: { testOnly: true } }, promoted),
    "hidden"
  );
  assert.equal(
    classifyOfficialJobLinkedRole({ ...role, source_type: "external" }, promoted),
    "hidden"
  );
  assert.equal(classifyOfficialJobLinkedRole(undefined, promoted), "hidden");
});

test("a card entry's record says nothing was sent, and the older prompt path keeps asking for consent", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "local-check-only";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "local-check-only";
  const { buildOfficialJobsOneScreenEntryRecord } = await import("./oneScreenEntry.server");
  const entry = { slug: "example-engineer", kind: "role" as const, roleId: "role-1", companyName: "예시회사", roleTitle: "Engineer" };
  const record = buildOfficialJobsOneScreenEntryRecord({ entry, roleSaved: true });
  assert.match(record, /pressed "sign up and apply"/);
  assert.match(record, /Nothing has been sent to the company: the application goes only once they approve it in Career chat\./);
  assert.match(buildOfficialJobsOneScreenEntryRecord({ entry, roleSaved: false }), /could not be saved/);
  const similar = buildOfficialJobsOneScreenEntryRecord({
    entry: { ...entry, kind: "paused" },
    similar: [
      { roleId: "h1", companyName: "Northfield", roleTitle: "Backend", harper: true, reason: null },
      { roleId: "p2", companyName: "Toss", roleTitle: "Server", harper: false, reason: null },
    ],
  });
  assert.match(similar, /whose Harper role is paused/);
  assert.match(similar, /Backend at Northfield \(Harper-connected role, role h1\); Server at Toss \(public posting, role p2\)/);
  assert.match(buildOfficialJobsOneScreenEntryRecord({ entry: { ...entry, kind: "bundle" }, similar: [] }), /No similar roles were ready/);

  const { buildCareerPostOnboardingContextSection } = await import("../career/prompts/postOnboardingGuide");
  const base = { companyName: "예시회사", roleTitle: "Engineer", verifiedActiveRoleId: "role-1", hasLinkedRole: true };
  const withRecord = buildCareerPostOnboardingContextSection({
    context: { entryOpportunity: { ...base, oneScreenRecord: record } },
    toolNames: ["apply_to_internal_role"],
  });
  assert.ok(withRecord.includes(record));
  assert.match(withRecord, /company sharing still needs explicit introduction consent/);
  assert.match(withRecord, /Tool-only exact active roleId: "role-1"/);
  const facts = buildCareerPostOnboardingContextSection({
    context: { entryOpportunity: { ...base, oneScreenRecord: record } },
    factsOnly: true,
  });
  assert.ok(facts.includes(record));
});

test("the chat receipt says why they came and agrees to nothing, in both languages", async () => {
  // The module's imports create Supabase clients when loaded; nothing here calls them.
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "local-check-only";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "local-check-only";
  const { buildOfficialJobsOneScreenReceipt } = await import("./oneScreenEntry.server");
  const entry = { slug: "example-engineer", kind: "role" as const, roleId: "role-1", companyName: "예시회사", roleTitle: "Engineer" };
  const receipt = (kind: "role" | "bundle" | "paused", locale: "ko" | "en") =>
    buildOfficialJobsOneScreenReceipt({ entry: { ...entry, kind }, hasResume: true, locale });
  assert.equal(receipt("role", "ko"), "안녕하세요. 예시회사 Engineer 공고 보고 지원하려고 왔어요.");
  assert.equal(receipt("role", "en"), "Hi. I came from the Engineer posting at 예시회사 and would like to apply.");
  assert.equal(receipt("paused", "ko"), "안녕하세요. 예시회사 Engineer 공고 보고 왔어요.");
  assert.equal(receipt("bundle", "en"), "Hi. I came from the Engineer posting at 예시회사.");
  for (const kind of ["role", "bundle"] as const) assert.doesNotMatch(receipt(kind, "ko"), /동의|소개/);
});

test("a failed material says which part failed, in both languages", async () => {
  const { getOneScreenCopy } = await import("./oneScreenCopy");
  const ko = getOneScreenCopy("ko");
  const en = getOneScreenCopy("en");
  // LinkedIn only and the profile could not be read: never blame a CV that was not given.
  assert.match(ko.materialFailed({ part: "profile", linkedin: true, resume: false }), /^LinkedIn 프로필을 읽지 못했어요/);
  assert.match(en.materialFailed({ part: "profile", linkedin: true, resume: false }), /^We couldn't read your LinkedIn profile/);
  assert.doesNotMatch(ko.materialFailed({ part: "profile", linkedin: true, resume: false }), /이력서를 읽지/);
  // The CV's text could not be read.
  assert.match(ko.materialFailed({ part: "resume", linkedin: true, resume: true }), /이력서를 빼고 LinkedIn만/);
  assert.match(ko.materialFailed({ part: "resume", linkedin: false, resume: true }), /LinkedIn 주소를 넣어/);
  assert.match(en.materialFailed({ part: "resume", linkedin: false, resume: true }), /add your LinkedIn URL/);
  // Both given and the profile failed as a whole.
  assert.match(ko.materialFailed({ part: "profile", linkedin: true, resume: true }), /^자료를 읽지 못했어요/);
  assert.match(en.materialFailed({ part: "profile", linkedin: true, resume: true }), /^We couldn't read that\. Check your LinkedIn URL/);
  // A CV only and the profile failed as a whole: that was the CV, never a LinkedIn that was not given.
  for (const copy of [ko, en]) {
    assert.equal(
      copy.materialFailed({ part: "profile", linkedin: false, resume: true }),
      copy.materialFailed({ part: "resume", linkedin: false, resume: true })
    );
  }
  assert.equal(
    ko.materialFailed({ part: "profile", linkedin: false, resume: true }),
    "이력서를 읽지 못했어요. 다른 이력서 파일을 올리거나 LinkedIn 주소를 넣어 주세요."
  );
  assert.equal(
    en.materialFailed({ part: "profile", linkedin: false, resume: true }),
    "We couldn't read your CV. Upload another CV file or add your LinkedIn URL."
  );
  assert.doesNotMatch(ko.materialFailed({ part: "profile", linkedin: false, resume: true }), /주소를 확인/);
  assert.doesNotMatch(en.materialFailed({ part: "profile", linkedin: false, resume: true }), /Check your LinkedIn/);
});

test("a member's card says what its one button does, and what it sends into chat", async () => {
  const { getOneScreenCopy } = await import("./oneScreenCopy");
  const ko = getOneScreenCopy("ko");
  const en = getOneScreenCopy("en");
  assert.equal(ko.memberSubmit.role, "지원하기");
  assert.equal(ko.memberSubmit.similar, "공고 보기");
  assert.equal(ko.submit.role, "가입하고 지원하기");
  assert.equal(ko.submit.similar, "가입하고 공고 보기");
  assert.equal(ko.memberRequest.role("Northfield · Backend"), "Northfield · Backend 공고 보고 왔어요. 지원하고 싶어요.");
  assert.equal(ko.applied("12월 8일"), "12월 8일에 이 자리에 지원했어요.");
  assert.equal(ko.applied(null), "이미 이 자리에 지원했어요.");
  assert.equal(en.applied(null), "You've already applied to this role.");
  assert.equal(ko.progress(1, 2), "가입까지 2개 중 1개 완료");
});

test("a member's button: what the server answered becomes the card's next state, and its chat request is sent once", async () => {
  const { applyOneScreenAsMember, rememberOneScreenChatRequest, takeOneScreenChatRequest } = await import("./oneScreenClient");
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as never;
  const args = { slug: "acme-pm", locale: "ko" as const };
  assert.deepEqual(await applyOneScreenAsMember({ ...args, fetchWithAuth: answer(409, { code: "not_member" }) }), { status: "not_member" });
  assert.deepEqual(await applyOneScreenAsMember({ ...args, fetchWithAuth: answer(409, { code: "one_screen_unavailable" }) }), { status: "unavailable" });
  assert.deepEqual(await applyOneScreenAsMember({ ...args, fetchWithAuth: answer(500, {}) }), { status: "error" });
  assert.deepEqual(
    await applyOneScreenAsMember({ ...args, fetchWithAuth: answer(200, { ok: true, roleId: "r", applied: { at: "2026-12-08T01:00:00Z" }, mentions: [] }) }),
    { status: "applied", at: "2026-12-08T01:00:00Z", roleId: "r" }
  );
  const mentions = [{ label: "Acme · PM", roleId: "r" }];
  assert.deepEqual(
    await applyOneScreenAsMember({ ...args, fetchWithAuth: answer(200, { ok: true, roleId: "r", applied: null, mentions }) }),
    { status: "saved", mentions, roleId: "r" }
  );

  // The request waits in this tab until Career opens, once, and never late.
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const globals = globalThis as { window?: unknown };
  const previous = globals.window;
  globals.window = { sessionStorage };
  try {
    rememberOneScreenChatRequest({ text: "Acme · PM 공고 보고 왔어요. 지원하고 싶어요.", opportunityMentions: mentions, applyRequest: false });
    const taken = takeOneScreenChatRequest();
    assert.equal(taken?.text, "Acme · PM 공고 보고 왔어요. 지원하고 싶어요.");
    assert.equal(taken?.applyRequest, false);
    assert.deepEqual(taken?.opportunityMentions, mentions);
    assert.equal(takeOneScreenChatRequest(), null, "taken once");
    store.set("harper_onescreen_chat_request", JSON.stringify({ key: `onescreen:${Date.now() - 11 * 60_000}`, text: "late" }));
    assert.equal(takeOneScreenChatRequest(), null, "older than ten minutes: dropped");
  } finally {
    globals.window = previous;
  }
});

test("the posting's own buttons say what the card's main button says, for a visitor and for a member", async () => {
  const { getOneScreenCopy, oneScreenMainButtonLabel } = await import("./oneScreenCopy");
  const ko = getOneScreenCopy("ko");
  const en = getOneScreenCopy("en");
  const label = (which: "role" | "similar" | "noSimilar", member: Parameters<typeof oneScreenMainButtonLabel>[1]["member"]) =>
    oneScreenMainButtonLabel(ko, { which, member });
  const member = { member: true, applied: null };
  // Not signed in, or signed in but not signed up yet: the sign-up button.
  assert.equal(label("role", null), "가입하고 지원하기");
  assert.equal(label("similar", null), "가입하고 공고 보기");
  assert.equal(label("noSimilar", { member: false, applied: null }), "가입하고 비슷한 공고 추천받기");
  // A member: the member card's one button.
  assert.equal(label("role", member), "지원하기");
  assert.equal(label("similar", member), "공고 보기");
  assert.equal(label("noSimilar", member), "비슷한 공고 추천받기");
  // A member who already applied to the 1:1 posting's Role: the card's "진행 상황 보기".
  assert.equal(label("role", { member: true, applied: { at: "2026-12-08T01:00:00Z" } }), "진행 상황 보기");
  assert.equal(label("similar", { member: true, applied: { at: "2026-12-08T01:00:00Z" } }), "공고 보기");
  assert.equal(oneScreenMainButtonLabel(en, { which: "role", member: null }), "Sign up and apply");
  assert.equal(oneScreenMainButtonLabel(en, { which: "similar", member }), "See roles");
});

test("the page's buttons go to an applied member's progress exactly when they say 진행 상황 보기", async () => {
  const { getOneScreenCopy, oneScreenMainButtonLabel, oneScreenMemberApplied } = await import("./oneScreenCopy");
  const ko = getOneScreenCopy("ko");
  const applied = { member: true, applied: { at: "2026-12-08T01:00:00Z" } };
  const cases = [
    { which: "role", member: applied },
    { which: "role", member: { member: true, applied: null } },
    { which: "role", member: { member: false, applied: { at: null } } },
    { which: "role", member: null },
    { which: "similar", member: applied },
    { which: "noSimilar", member: applied },
  ] as const;
  for (const args of cases) {
    assert.equal(oneScreenMemberApplied(args), oneScreenMainButtonLabel(ko, args) === ko.appliedProgress);
  }
  assert.equal(oneScreenMemberApplied({ which: "role", member: applied }), true);
});

test("the code line puts no particle right after the address", async () => {
  const { getOneScreenCopy } = await import("./oneScreenCopy");
  const line = getOneScreenCopy("ko").codeSentTo("someone@example.com");
  assert.equal(line, "someone@example.com 주소로 코드를 보냈어요.");
  assert.doesNotMatch(line, /\.com(으)?로/);
});

test("a member's request for a posting with nothing similar asks Harper to find roles like it", async () => {
  const { getOneScreenCopy } = await import("./oneScreenCopy");
  for (const locale of ["ko", "en"] as const) {
    const copy = getOneScreenCopy(locale);
    assert.ok(copy.memberSubmit.noSimilar && copy.memberHint.noSimilar);
    assert.match(copy.memberRequest.noSimilar("Acme PM"), /찾아 주세요|find roles like it/);
    assert.match(copy.memberRequest.similar("Acme PM"), /지원할 곳을 고르고|choose where to apply/);
  }
});

test("the line under the card's title fits its button, and a member's card has none", async () => {
  const { getOneScreenCopy, oneScreenPanelSub } = await import("./oneScreenCopy");
  const ko = getOneScreenCopy("ko");
  const en = getOneScreenCopy("en");
  const sub = (which: "role" | "similar" | "noSimilar", member = false, checking = false) =>
    oneScreenPanelSub(ko, { which, member, checking });
  assert.equal(sub("role"), "가입하면 Harper 채팅에서 실제 회사와 보낼 자료를 보여 드려요. 승인하시면 지원해요.");
  assert.equal(sub("similar"), "가입하면 이 공고와 비슷한 자리를 담아 드려요. 어디에 지원할지는 Harper가 여쭤볼게요.");
  // Nothing similar ready: Harper asks what they want and finds roles, as the button "가입하고 비슷한 공고 추천받기" says.
  assert.equal(sub("noSimilar"), "가입하면 Harper가 원하시는 조건을 여쭤보고 이 공고와 비슷한 자리를 찾아 드려요.");
  assert.equal(
    oneScreenPanelSub(en, { which: "noSimilar", member: false, checking: false }),
    "Sign up, and Harper asks what you're looking for and finds roles like this one."
  );
  // A member (applied or not, any posting) and the moment a signed-in account is being checked: no "가입하면" line.
  for (const which of ["role", "similar", "noSimilar"] as const) {
    assert.equal(sub(which, true), null);
    assert.equal(sub(which, false, true), null);
  }
});

test("the progress box names how the account was made", async () => {
  const { getOneScreenCopy } = await import("./oneScreenCopy");
  assert.equal(getOneScreenCopy("ko").progressRows.account, "계정 (이메일)");
  assert.equal(getOneScreenCopy("ko").progressRows.accountGoogle, "계정 (Google)");
  assert.equal(getOneScreenCopy("en").progressRows.accountGoogle, "Account (Google)");
});
