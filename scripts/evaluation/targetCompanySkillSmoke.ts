/** Isolated synthesis probe; no account, database, discovery tools or outward actions. */
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import Module from "node:module";

const moduleLoader = Module as unknown as { _load: (...args: unknown[]) => unknown };
const originalLoad = moduleLoader._load;
moduleLoader._load = function (name, ...args) {
  return name === "server-only" ? {} : originalLoad.call(this, name, ...args);
};

async function main() {
  const task = path.resolve("docs/evaluation/career-dream-opportunity");
  const runDir = path.join(task, "runs", `skill-smoke-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  await fs.mkdir(runDir, { recursive: true, mode: 0o700 });
  const save = (name: string, value: unknown) => fs.writeFile(path.join(runDir, name), JSON.stringify(value, null, 2), { mode: 0o600 });
  const fixtureText = await fs.readFile(path.join(task, "cases-v1.json"), "utf8");
  const fixture = JSON.parse(fixtureText).cases.find((item: { id: string }) => item.id === "korean-nlp-anthropic");
  const requests: unknown[] = [];
  const blocked: string[] = [];
  const liveFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.openai.com" || !["/v1/responses", "/v1/chat/completions"].includes(url.pathname)) {
      blocked.push(`${url.origin}${url.pathname}`);
      throw new Error("This synthesis probe only permits model requests");
    }
    const entry: Record<string, unknown> = { url: url.href, body: typeof init?.body === "string" ? JSON.parse(init.body) : null };
    requests.push(entry);
    const response = await liveFetch(input, init);
    entry.status = response.status;
    entry.response = await response.clone().text();
    await save("provider.json", requests);
    return response;
  };
  const { prepareHarperInput } = await import("../../src/lib/career/harper/input");
  const { runCareerChatAssistant } = await import("../../src/lib/career/llm");
  const { careerTextAssistantModelOptions, DEFAULT_CAREER_TEXT_CHAT_MODEL } = await import("../../src/lib/career/textChatModelConfig");
  const { CAREER_DEV_SKILL } = await import("../../src/lib/career/devSkill");
  const requestTime = new Date();
  const sourcePacket = [
    "Public research packet checked 2026-11-27. This limited synthesis probe has no live discovery tools. It does not establish current personal contact details or hiring-team ownership.",
    "https://www.anthropic.com/careers — Anthropic values independent research, writing and open-source contributions as evidence of ability. This company-wide guidance is not a role's selection rubric.",
    "https://alignment.anthropic.com/2025/introducing-safeguards-research-team/ — The 2025 team announcement describes jailbreak robustness, automated red teaming and monitoring. It names team members and collaboration with Fellows and MATS. Historical membership is not verified current membership or an introduction path.",
    "https://alignment.anthropic.com/2024/anthropic-fellows-program/ — Historical program: full-time research, work authorization and location conditions, and no guaranteed employment offer. Its July 2026 update points to a newer announcement. This packet does not include the current cohort's conditions.",
  ].join("\n\n");
  const input = await prepareHarperInput({
    admin: {} as never, userId: "synthetic-target-company", conversationId: "synthetic-synthesis",
    channel: "web_chat", runKind: "chat", locale: "ko", timeZone: "Asia/Seoul", requestTime,
    version: "professional", onboardingActive: false, signupFinished: true, userChatTurnCount: 20,
    event: { kind: "user_message", scenario: "chat", channel: "web_chat", summary: "The person sent a message.", facts: [], replyExpected: true },
    devSkills: [CAREER_DEV_SKILL], allowedToolNames: [],
    workspaceText: `# USER.md\n${fixture.profile}\n${fixture.constraints}\n\n# GOAL.md\n${fixture.request}`,
    workBundle: [sourcePacket],
  });
  const messages = [{ role: "user" as const, content: `${fixture.request}\n이 회사에 가기 위해 하면 좋은 것들을 전부 알려줘.` }];
  await save("input.json", { blocks: input.blocks, tools: input.tools, messages });
  const started = Date.now();
  try {
    const result = await runCareerChatAssistant({
      ...careerTextAssistantModelOptions(DEFAULT_CAREER_TEXT_CHAT_MODEL),
      systemBlocks: input.blocks, messages, tools: input.tools, responseLocale: "ko",
      executeTool: async () => { throw new Error("No tools are available in this synthesis probe"); },
      abortSignal: AbortSignal.timeout(180_000), usageLabel: "evaluation:target-company-synthesis",
    });
    await save("output.json", result);
  } finally {
    await save("manifest.json", {
      caseId: fixture.id, fixtureVersion: "v1", fixtureSha256: crypto.createHash("sha256").update(fixtureText).digest("hex"),
      sourcePacket, sourceDate: "2026-11-27", requestedModel: careerTextAssistantModelOptions(DEFAULT_CAREER_TEXT_CHAT_MODEL),
      inputSha256: crypto.createHash("sha256").update(JSON.stringify(input.blocks)).digest("hex"),
      elapsedMs: Date.now() - started, providerCalls: requests.length, blockedRequests: blocked,
      limitations: "One synthetic development case; production input assembly and model wrapper, with tools disabled. No live discovery, HTTP admission, durable resumption or hiring outcome is measured. Review the full output; no keyword quality gate.",
    });
    globalThis.fetch = liveFetch;
    console.log(runDir);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
