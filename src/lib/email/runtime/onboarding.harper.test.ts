import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import Module from "node:module";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.ANTHROPIC_API_KEY ||= "test-anthropic-key";

let llmCalls = 0;
const internalCalls: Array<{ path: string; body: any }> = [];
let onboarding: typeof import("./onboarding");

const modules = Module as unknown as { _load: (...args: any[]) => any };
const originalLoad = modules._load;
const tables: Record<string, any> = {
  talent_setting: { user_id: "user", is_onboarding_done: false, preferred_locale: "ko" },
  talent_users: { user_id: "user", name: "지수", resume_links: [] },
  email_reply_jobs: { id: "job", metadata: {} },
};

before(async () => {
  const mocks: Record<string, unknown> = {
    "@/lib/career/llm": {
      runCareerChatAssistant: async () => {
        llmCalls++;
        return JSON.stringify({ replyBody: "링크를 받았어요.", profilePatch: {}, hasRequiredProfileMaterial: true });
      },
    },
    "./internalApi": {
      callEmailInternalApi: async (path: string, body: any) => {
        internalCalls.push({ path, body });
        if (path.endsWith("/ingest-profile")) tables.talent_users = { ...tables.talent_users, resume_links: body.links };
        return path.endsWith("/ingest-profile")
          ? { ok: true, linkedinUrl: "https://www.linkedin.com/in/jisoo", stats: {} }
          : { seeded: true };
      },
    },
    "./store": {
      assertEmailLease: async () => tables.email_reply_jobs,
      emailLocale: () => "ko",
      ensureEmailConversation: async () => "conversation",
      readRow: async (_admin: unknown, table: string) => tables[table] ?? null,
      updateEmailJob: async (_admin: unknown, _kind: string, _id: string, _owner: string, patch: any) => {
        tables.email_reply_jobs = { ...tables.email_reply_jobs, ...patch };
      },
      updateRow: async () => {},
    },
    "./transport": { deliverEmail: async () => "provider-id" },
    "@/lib/email/send": { getDefaultResendFromEmail: () => "harper@example.test" },
  };
  modules._load = function (request: string, parent: any, ...rest: any[]) {
    if (parent?.filename?.endsWith("/email/runtime/onboarding.ts") && request in mocks) return mocks[request];
    return originalLoad.call(this, request, parent, ...rest);
  };
  onboarding = await import("./onboarding");
});
after(() => { modules._load = originalLoad; });

function context() {
  const admin = {
    from: () => {
      const query: any = {
        select: () => query, eq: () => query, limit: () => query,
        maybeSingle: async () => ({ data: { id: "sent-followup" }, error: null }),
      };
      return query;
    },
  };
  return {
    admin, job: { id: "job", kind: "reply", metadata: {} }, owner: "owner",
    inbound: { id: "inbound" }, received: {}, body: "링크드인 보내드려요 https://www.linkedin.com/in/jisoo",
    thread: "", sender: "jisoo@example.test", subject: "Re: 가입", recipients: [], attachments: [],
    talentId: "user", conversationId: "conversation", replyAlias: "reply+token@reply.test",
    companyRequestId: null, sourceMessage: { id: 7 },
  } as any;
}

async function withRuntime<T>(runtime: string | undefined, work: () => Promise<T>) {
  const previous = process.env.CAREER_AGENT_RUNTIME;
  if (runtime === undefined) delete process.env.CAREER_AGENT_RUNTIME;
  else process.env.CAREER_AGENT_RUNTIME = runtime;
  try { return await work(); }
  finally {
    if (previous === undefined) delete process.env.CAREER_AGENT_RUNTIME;
    else process.env.CAREER_AGENT_RUNTIME = previous;
  }
}

test("Harper runtime: a reply to the signup follow-up is answered by Harper's own mail turn, with facts instead of rules", async () => {
  llmCalls = 0; internalCalls.length = 0; tables.email_reply_jobs = { id: "job", metadata: {} };
  tables.talent_users = { ...tables.talent_users, resume_links: [] };
  const ctx = context();
  const body = await withRuntime("harper", () => onboarding.processSignupFollowup(ctx));
  assert.equal(body, null, "no separate model writes the reply");
  assert.equal(llmCalls, 0);
  assert.deepEqual(internalCalls.map(call => call.path), [
    "/api/internal/career/email-onboarding/ingest-profile",
    "/api/internal/career/email-onboarding/seed-profile-submit",
  ]);
  assert.equal(ctx.job.kind, "signup_followup_reply");
  const facts = await withRuntime("harper", () => onboarding.signupFollowupContext(ctx));
  assert.match(facts, /answers Harper's signup follow-up, which is sent once/);
  assert.match(facts, /were read into the profile/);
  assert.match(facts, /Saved profile material: links https:\/\/www\.linkedin\.com\/in\/jisoo/);
  assert.match(facts, /Signup continues at .*\/career\/onboarding/);
  assert.doesNotMatch(facts, /Never|Ask for|Use the shared/);
});

test("legacy runtime: the signup follow-up model writes the reply and the rules stay as they were", async () => {
  llmCalls = 0; internalCalls.length = 0; tables.email_reply_jobs = { id: "job", metadata: {} };
  tables.talent_users = { ...tables.talent_users, resume_links: [] };
  const ctx = context();
  const body = await withRuntime("legacy", () => onboarding.processSignupFollowup(ctx));
  assert.equal(body, "링크를 받았어요.");
  assert.equal(llmCalls, 1);
  assert.match(await withRuntime("legacy", () => onboarding.signupFollowupContext(ctx)), /^This is a reply to the one-time signup follow-up\./);
});
