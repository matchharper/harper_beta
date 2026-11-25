import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import Module from "node:module";
import type { HarperEventTurnArgs } from "@/lib/career/harper/turn";

const harperTurns: HarperEventTurnArgs[] = [];
let kickoffCalls = 0;
let inserted: any[] = [];
let autoStart: typeof import("./kickoff").autoStartClaimedTalentConversation;

const modules = Module as unknown as { _load: (...args: any[]) => any };
const originalLoad = modules._load;

before(async () => {
  const mocks: Record<string, unknown> = {
    "@/lib/career/prompts": {
      buildCareerKickoffOpeningMessage: () => "어떤 일을 찾고 계세요?",
      buildCareerKickoffSystemPrompt: () => "kickoff system",
      buildCareerKickoffUserPrompt: () => "kickoff user",
      getCareerKickoffFallback: () => ({ acknowledgement: "fallback", insight: "fallback" }),
    },
    "@/lib/career/llm": {
      runCareerKickoff: async () => {
        kickoffCalls++;
        return JSON.stringify({ acknowledgement: "반가워요.", insight: "이력을 읽었어요." });
      },
    },
    "@/lib/career/harper/turn": {
      runHarperEventTurn: async (args: HarperEventTurnArgs) => {
        harperTurns.push(args);
        return { status: "queued" };
      },
    },
    "@/lib/career/translatedCareerMessage": { careerT: (_locale: string, _key: string, fallback: string) => fallback },
    "@/lib/talentOnboarding/server": {
      buildTalentProfileContext: () => "",
      fetchTalentContextPromptSnapshot: async () => ({}),
      fetchTalentSetting: async () => ({ preferred_locale: "ko", is_onboarding_done: false, blocked_companies: [] }),
      fetchTalentStructuredProfile: async () => ({ talentExperiences: [], talentEducations: [], talentExtras: [] }),
      getTalentProfileVisibilityLabel: () => "visible",
      TALENT_PENDING_QUESTION_PREFIX: "__PENDING_Q__::",
      normalizeTalentBlockedCompanies: (value: string[]) => value,
      getTalentSupabaseAdmin: () => null,
      renderTalentContextPrompt: () => "",
      toTalentDisplayName: () => "지수",
    },
  };
  modules._load = function (request: string, parent: any, ...rest: any[]) {
    if (parent?.filename?.endsWith("/talentOnboarding/kickoff.ts") && request in mocks) return mocks[request];
    return originalLoad.call(this, request, parent, ...rest);
  };
  autoStart = (await import("./kickoff")).autoStartClaimedTalentConversation;
});
after(() => { modules._load = originalLoad; });

function admin() {
  inserted = [];
  return {
    from(table: string) {
      const query: any = {
        select: () => query,
        eq: () => query,
        update: () => query,
        insert(rows: any[]) {
          inserted.push(...rows);
          query.result = { data: rows.map((row, index) => ({ id: index + 1, ...row })), error: null };
          return query;
        },
        single: async () => ({ data: { id: "conversation", user_id: "user", stage: "chat" }, error: null }),
        then: (resolve: any, reject: any) =>
          Promise.resolve(query.result ?? (table === "talent_messages" ? { count: 0, error: null } : { data: null, error: null }))
            .then(resolve, reject),
      };
      return query;
    },
  } as any;
}

const args = () => ({
  admin: admin(),
  conversation: { id: "conversation", user_id: "user", stage: "profile" } as any,
  profile: { resume_file_name: "resume.pdf", resume_links: ["https://linkedin.com/in/jisoo"], resume_text: "이력" } as any,
  user: { id: "user", email: "jisoo@example.test" } as any,
});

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

test("Harper runtime: a claimed conversation starts with Harper's first-contact turn instead of the kickoff model", async () => {
  harperTurns.length = 0;
  kickoffCalls = 0;
  const result = await withRuntime("harper", () => autoStart(args()));
  assert.equal(kickoffCalls, 0);
  assert.deepEqual(inserted.map(row => row.message_type), ["profile_submit"], "no scripted kickoff or pending question");
  assert.equal(result?.conversation.stage, "chat");
  assert.equal(harperTurns.length, 1);
  const [turn] = harperTurns;
  assert.equal(turn.mode, "enqueue");
  assert.equal(turn.idempotencyKey, "first_contact:conversation");
  assert.equal(turn.userId, "user");
  assert.equal(turn.conversationId, "conversation");
  assert.equal(turn.event.kind, "first_contact");
  assert.equal(turn.event.channel, "web_chat");
  assert.equal(turn.event.scenario, "kickoff", "the signup form was just submitted and they have not written yet");
  assert.doesNotMatch(turn.event.facts.join("\n"), /signup form is not finished/);
  assert.equal(turn.event.replyExpected, true);
  assert.match(turn.event.facts.join("\n"), /Signup materials: a resume, 1 link\./);
});

test("legacy runtime: the kickoff model writes the opening as before and Harper is not woken", async () => {
  harperTurns.length = 0;
  kickoffCalls = 0;
  await withRuntime("legacy", () => autoStart(args()));
  assert.equal(kickoffCalls, 1);
  assert.equal(harperTurns.length, 0);
  assert.deepEqual(inserted.map(row => row.message_type), ["profile_submit", "system", "system"]);
  assert.equal(inserted[1].content, "반가워요.\n\n이력을 읽었어요.");
});
