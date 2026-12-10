import assert from "node:assert/strict";
import test from "node:test";
import {
  fixedMailAuditId, readSignupPosting, signupCallName, signedUpWhen, signupMail, welcomeMail, type SignupPosting,
} from "./signupMails.server";
import { runSignupMail, signupMailNumber } from "./background/signupMailRun";
import { signupDestination } from "./signupDestination";

/** A read-only admin: each table answers with its rows (maybeSingle takes the first), and RPC calls are recorded. */
function fakeAdmin(rows: Record<string, unknown>) {
  const rpc: Array<{ name: string; args: unknown }> = [];
  const from = (table: string) => {
    if (!(table in rows)) throw new Error(`unexpected read of ${table}`);
    const value = rows[table];
    const list = Array.isArray(value) ? value : value == null ? [] : [value];
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "like", "order", "limit", "in", "is"]) builder[method] = () => builder;
    builder.maybeSingle = async () => ({ data: list[0] ?? null, error: null });
    builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: list, count: list.length, error: null });
    return builder;
  };
  const admin = {
    from,
    rpc: async (name: string, args: unknown) => {
      rpc.push({ name, args });
      return { data: "completed_by_harper", error: null };
    },
  };
  return { admin: admin as never, rpc };
}

function unfinishedSignup(landingPath: string) {
  return fakeAdmin({
    talent_setting: { is_onboarding_done: false },
    talent_messages: [],
    talent_conversations: [{ stage: "profile" }],
    talent_activity_events: [],
    gtm_mails: [],
    logs: [{ created_at: "2026-12-10T02:00:00Z", meta_data: { landingPath, landingSource: "official_jobs" } }],
    talent_users: { resume_text: null, resume_links: [], headline: null, bio: null, deleted_at: null },
    talent_experiences: [],
  });
}

test("someone who started on a /jobs posting's card gets the fixed emails too, not one Harper writes", async () => {
  const run = {
    id: "run-1", talent_id: "u1", conversation_id: "c1", status: "handed_off", trigger: "career_schedule_due",
    trigger_payload: { sourceEvents: [{ scheduleKey: "career_check_in", signupContact: { run: 1, of: 2 } }] },
  } as never;
  // Here another worker already moved the run on, so each stops once it has taken the fixed email.
  for (const landingPath of ["/jobs/acme-backend-engineer-seoul", "/career/join?lid=abc"]) {
    const signup = unfinishedSignup(landingPath);
    assert.equal(await runSignupMail(signup.admin, run), false);
    assert.deepEqual(signup.rpc.map((call) => call.name), ["complete_career_fixed_mail_run"]);
  }
});

const NORTHFIELD: SignupPosting = { slug: "northfield-product-designer-seoul", title: "Product Designer", company: "Northfield" };
const CARD_URL = /\(https?:\/\/[^)\s]+\/jobs\/northfield-product-designer-seoul\?onescreen=1\)/;

test("the /jobs version opens with the posting their signup started on and sends them back to its card", () => {
  const ko = signupMail("ko", 1, "하늘", "yesterday", NORTHFIELD);
  assert.equal(ko.subject, signupMail("ko", 1, "하늘", "yesterday").subject);
  assert.equal(ko.body.split("\n\n")[0],
    "하늘님, 어제 Northfield Product Designer 공고에서 가입을 시작하셨는데 아직 마무리되지 않았어요. 이력서나 링크드인만 있으면 이어서 진행할 수 있어요.");
  assert.match(ko.body, new RegExp(`\\[가입 이어 하기\\]${CARD_URL.source}`));
  assert.doesNotMatch(ko.body, /\/career\/join|아는 정보가 부족해서/);
  const en = signupMail("en", 1, "Sky", "today", NORTHFIELD);
  assert.equal(en.body.split("\n\n")[0],
    "Hi Sky, you started signing up from the Product Designer posting at Northfield today, but it isn't finished yet. A resume or LinkedIn is all you need to continue.");
  assert.match(en.body, new RegExp(`\\[Continue signing up\\]${CARD_URL.source}`));
  assert.doesNotMatch(en.body, /\/career\/join|don't know enough/);
  // Hojin's wording stays around it.
  assert.match(ko.body, /이 메일에 링크드인 주소 혹은 이력서만 답장으로 보내 주세요/);
  assert.match(en.body, /Just reply to this email with your LinkedIn URL or your resume/);
});

test("the second /jobs email keeps the few-lines ask and leaves out the text for an AI, which the card has no step for", () => {
  for (const mail of [signupMail("ko", 2, "하늘", "earlier", NORTHFIELD), signupMail("en", 2, "Sky", "earlier", NORTHFIELD)]) {
    assert.doesNotMatch(mail.body, /materials=ai|\/career\/join|AI/);
    assert.match(mail.body, /한두 줄로만 적어 주셔도 충분해요|a line or two about what you do now/);
    assert.doesNotMatch(mail.body, /\]\(http/); // no link left but the card's, and the second email has none
  }
  assert.equal(signupMail("ko", 2, "하늘", "earlier", NORTHFIELD).subject, signupMail("ko", 2, "하늘", "earlier").subject);
});

test("the card link is where a returning /jobs sign-up is sent", () => {
  const sent = signupDestination({ query: {}, signedUpFromJobs: true, signupJobSlug: NORTHFIELD.slug });
  const path = `${sent.pathname}?${new URLSearchParams(sent.query)}`;
  assert.ok(signupMail("ko", 1, "하늘", "today", NORTHFIELD).body.includes(`${path})`));
});

test("the posting comes from their first signup record as /jobs names it: an alias stays, a closed one keeps its name", async () => {
  const posting = (landingPath: string, job: Record<string, unknown> | null) => readSignupPosting(fakeAdmin({
    logs: [{ meta_data: { landingPath } }],
    // Only the posting row is read: the Role's real company (company_roles, company_workspace) never is.
    official_jobs: job ? [job] : [],
  }).admin, "u1");
  const alias = await posting("/jobs/high-growth-companies-product-designer-seoul",
    { slug: "high-growth-companies-product-designer-seoul", role_title: "Product Designer (UX/UI)", company_name: "High-Growth Tech & AI Companies" });
  assert.deepEqual(alias, { slug: "high-growth-companies-product-designer-seoul", title: "Product Designer (UX/UI)", company: "High-Growth Tech & AI Companies" });
  assert.match(signupMail("ko", 1, "하늘", "earlier", alias).body,
    /^하늘님, High-Growth Tech & AI Companies Product Designer \(UX\/UI\) 공고에서 가입을 시작하셨는데/);
  // Taken down since (the page forwards the card link to /career/join with the posting): still named, in words that stay true.
  const closed = await posting("/jobs/acme-backend", { slug: "acme-backend", role_title: "Backend Engineer", company_name: "Acme", is_published: false });
  assert.equal(closed?.title, "Backend Engineer");
  assert.doesNotMatch(signupMail("ko", 1, "하늘", "earlier", closed).body.split("\n\n")[0], /지원/);
  // A signup link that carried the posting counts; a posting whose row is gone doesn't.
  assert.equal((await posting("/career?source=official_jobs&job_slug=acme-backend", { slug: "acme-backend", role_title: "Backend Engineer", company_name: "" }))?.company, "");
  assert.equal(await posting("/jobs/gone", null), null);
});

test("a signup that didn't start on a posting gets exactly today's emails", async () => {
  const notPosting = await readSignupPosting(fakeAdmin({ logs: [{ meta_data: { landingPath: "/career/join?lid=abc" } }] }).admin, "u1");
  assert.equal(notPosting, null);
  for (const locale of ["ko", "en"] as const)
    for (const n of [1, 2] as const) assert.deepEqual(signupMail(locale, n, "하늘", "yesterday", notPosting), signupMail(locale, n, "하늘", "yesterday"));
  assert.match(signupMail("ko", 1, "하늘", "today").body, /\[가입 이어 하기\]\(https?:\/\/[^)]+\/career\/join\)/);
  assert.match(signupMail("ko", 2, "하늘", "today").body, /\[AI에 붙여 넣을 글 보기\]\(https?:\/\/[^)]+\/career\/join\?materials=ai\)/);
});

test("the emails call them by the name they gave, else by their address before the @", () => {
  assert.equal(signupCallName("김하늘", "sky@example.com"), "김하늘");
  assert.equal(signupCallName(null, "haneul.kim@example.com"), "haneul.kim");
});

test("the first email says yesterday or today only when it was, in Seoul days", () => {
  const now = Date.parse("2026-12-10T23:30:00Z"); // 12/11 08:30 KST
  assert.equal(signedUpWhen("2026-12-10T05:00:00Z", now), "yesterday");
  assert.equal(signedUpWhen("2026-12-10T22:00:00Z", now), "today");
  assert.equal(signedUpWhen("2026-12-01T00:00:00Z", now), "earlier");
  assert.match(signupMail("ko", 1, "하늘", "yesterday").body, /하늘님, 어제 Harper에 가입/);
  assert.match(signupMail("ko", 1, "하늘", "earlier").body, /하늘님, Harper에 가입/);
});

test("the emails number themselves and the second links to the text for an AI", () => {
  assert.match(signupMail("ko", 1, "하늘", "today").subject, /^\[1\/2\] /);
  assert.match(signupMail("en", 2, "Sky", "today").subject, /^\[2\/2\] /);
  assert.match(signupMail("ko", 2, "하늘", "today").body, /\/career\/join\?materials=ai/);
});

test("the welcome carries what Harper does and where its first message is", () => {
  const { body } = welcomeMail("ko", "하늘");
  assert.match(body, /저는 하늘님께 관심을 가지실만한 기회를 찾고/);
  assert.match(body, /바로 서로를 소개하고 연결해드릴 수도 있어요/);
  assert.match(body, /\/career\)/);
});

test("only a run whose one source is the signup reservation is a signup email", () => {
  const run = (sources: unknown[]) => ({ trigger_payload: { sourceEvents: sources } }) as never;
  assert.equal(signupMailNumber(run([{ scheduleKey: "career_check_in", signupContact: { run: 1, of: 2 } }])), 1);
  assert.equal(signupMailNumber(run([{ scheduleKey: "career_check_in" }])), null);
  assert.equal(signupMailNumber(run([{ scheduleKey: "career_check_in", signupContact: { run: 2 } }, { sourceKind: "company_followup" }])), null);
});

test("an email's record id is a stable UUID", () => {
  assert.equal(fixedMailAuditId("career-welcome/a"), fixedMailAuditId("career-welcome/a"));
  assert.match(fixedMailAuditId("career-welcome/a"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
