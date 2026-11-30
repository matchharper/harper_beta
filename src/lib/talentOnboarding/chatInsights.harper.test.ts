import assert from "node:assert/strict";
import test from "node:test";
import Module from "node:module";

test("Harper runtime: onboarding fact extraction does not run; Harper writes USER.md itself", async () => {
  const modules = Module as unknown as { _load: (...args: any[]) => any };
  const load = modules._load;
  let extractionCalls = 0;
  let reads = 0;
  modules._load = function (request: string, parent: any, ...rest: any[]) {
    if (parent?.filename?.endsWith("/talentOnboarding/chatInsights.ts")) {
      if (request === "@/lib/career/llm")
        return { CAREER_LLM_CONFIG: { insightExtraction: {} }, runCareerInsightExtraction: async () => { extractionCalls++; return "{}"; } };
      if (request === "@/lib/talentOnboarding/server") return {};
    }
    return load.call(this, request, parent, ...rest);
  };
  const previous = process.env.CAREER_AGENT_RUNTIME;
  process.env.CAREER_AGENT_RUNTIME = "harper";
  try {
    const { extractAndPersistChatInsights } = await import("./chatInsights");
    const admin = { from: () => { reads++; throw new Error("no reads in the Harper runtime"); } };
    const changed = await extractAndPersistChatInsights({
      admin: admin as any,
      assistantContent: "서울에서 일하고 싶다고 하셨죠.",
      buildPrompt: () => "extract",
      conversationId: "conversation",
      logPrefix: "test",
      userId: "user",
    });
    assert.equal(changed, 0);
    assert.equal(extractionCalls, 0);
    assert.equal(reads, 0);
  } finally {
    modules._load = load;
    if (previous === undefined) delete process.env.CAREER_AGENT_RUNTIME;
    else process.env.CAREER_AGENT_RUNTIME = previous;
  }
});
