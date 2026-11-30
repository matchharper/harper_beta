import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import Module from "node:module";
import { NextRequest, NextResponse } from "next/server";
import type { HarperEventTurnArgs } from "@/lib/career/harper/turn";

const harperTurns: HarperEventTurnArgs[] = [];
let closeCalls = 0;
let extractions = 0;
let rows: any[] = [];
let POST: typeof import("./route").POST;

const modules = Module as unknown as { _load: (...args: any[]) => any };
const originalLoad = modules._load;

const admin = {
  from(table: string) {
    const filters: Array<(row: any) => boolean> = [];
    let insert: any[] | null = null;
    let update = false;
    const result = () => {
      if (table === "talent_conversations")
        return { data: update ? null : { id: "conversation", user_id: "user", stage: "profile" }, error: null };
      if (insert) {
        const saved = insert.map(row => ({ ...row, id: rows.length + 1, created_at: new Date().toISOString() }));
        rows.push(...saved);
        insert = null;
        return { data: saved, error: null };
      }
      return { data: rows.filter(row => filters.every(match => match(row))), error: null };
    };
    const query: any = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
      insert: (value: any) => { insert = Array.isArray(value) ? value : [value]; return query; },
      update: () => { update = true; return query; },
      single: async () => { const { data, error } = result(); return { data: Array.isArray(data) ? data[0] : data, error }; },
      maybeSingle: async () => { const { data, error } = result(); return { data: Array.isArray(data) ? data[0] ?? null : data, error }; },
      then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject),
    };
    return query;
  },
};

before(async () => {
  const mocks: Record<string, unknown> = {
    "next/server": { NextRequest, NextResponse, after: () => {} },
    "@/lib/supabaseServer": { getRequestUser: async () => ({ id: "user" }) },
    "@/lib/career/requestTextChatModel": { resolveCareerRequestTextChatModel: () => ({ model: "gpt-6-luna" }) },
    "@/lib/career/prompts": {
      buildCareerInsightExtractionPrompt: () => "extract",
      buildCareerOnboardingDeferCloseSystemPrompt: () => "close",
      getCareerOnboardingDeferFallbackCloseText: () => "fallback",
      getCareerOnboardingDeferPromptText: () => "prompt",
    },
    "@/lib/career/translatedCareerMessage": {
      getTranslatedCareerMessage: ({ fallback }: { fallback: string }) => fallback,
    },
    "@/lib/career/llm": {
      runCareerOnboardingDeferClose: async () => { closeCalls++; return "편할 때 이어가요."; },
    },
    "@/lib/talentOnboarding/chatInsights": {
      extractAndPersistChatInsights: async () => { extractions++; return 0; },
    },
    "@/lib/career/harper/turn": {
      runHarperEventTurn: async (args: HarperEventTurnArgs) => {
        harperTurns.push(args);
        const reply = { id: 99, user_id: "user", conversation_id: "conversation", role: "assistant",
          content: "알겠어요. 좋은 기회가 보이면 먼저 알려 드릴게요.", message_type: "chat", created_at: new Date().toISOString() };
        rows.push(reply);
        return { status: "completed", replyMessageId: reply.id, replyText: reply.content };
      },
    },
    "@/lib/talentOnboarding/server": {
      fetchAllTalentContexts: async () => [],
      fetchTalentContextsUpdatedAt: async () => null,
      fetchTalentSetting: async () => ({ preferred_locale: "ko", is_onboarding_done: false }),
      fetchTalentUserProfile: async () => ({}),
      getCareerOnboardingChecklistProgress: async () => null,
      getTalentSupabaseAdmin: () => admin,
      projectBriefsToLegacyInsights: () => ({}),
      toTalentContextResponse: (row: unknown) => row,
    },
  };
  modules._load = function (request: string, parent: any, ...rest: any[]) {
    if (parent?.filename?.endsWith("/onboarding/defer/route.ts") && request in mocks) return mocks[request];
    return originalLoad.call(this, request, parent, ...rest);
  };
  ({ POST } = await import("./route"));
});
after(() => { modules._load = originalLoad; });

const submit = () => POST(new NextRequest("http://localhost/api/talent/onboarding/defer", {
  method: "POST",
  body: JSON.stringify({ conversationId: "conversation", action: "submit", selectedOptions: ["open_to_good_opportunities"] }),
}));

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

test("Harper runtime: deferring signup wakes Harper with the saved choice; no close model or fact extraction", async () => {
  rows = []; harperTurns.length = 0; closeCalls = 0; extractions = 0;
  const response = await withRuntime("harper", submit);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(closeCalls, 0);
  assert.equal(extractions, 0);
  assert.equal(harperTurns.length, 1);
  const [turn] = harperTurns;
  assert.equal(turn.mode, "await");
  assert.equal(turn.event.kind, "onboarding_deferred");
  assert.equal(turn.event.scenario, "defer");
  assert.equal(turn.idempotencyKey, `onboarding_deferred:${body.userMessage.id}`);
  assert.match(turn.event.facts.join("\n"), /좋은 기회가 있다면 받고 싶다/);
  assert.equal(body.userMessage.messageType, "onboarding_status");
  assert.equal(body.assistantMessage.id, 99);
  assert.equal(body.assistantMessage.messageType, "chat");
  assert.deepEqual(rows.map(row => row.message_type), ["onboarding_status", "chat"], "no scripted close row");
});

test("legacy runtime: the close model and fact extraction run as before and Harper is not woken", async () => {
  rows = []; harperTurns.length = 0; closeCalls = 0; extractions = 0;
  const response = await withRuntime("legacy", submit);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(closeCalls, 1);
  assert.equal(extractions, 1);
  assert.equal(harperTurns.length, 0);
  assert.equal(body.assistantMessage.messageType, "onboarding_pause_close");
  assert.equal(body.assistantMessage.content, "편할 때 이어가요.");
});
