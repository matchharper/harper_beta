/**
 * Renders the Harper input for representative turns from fixture data and checks the contract
 * of docs/harper-redesign/implementation-plan-ko.md G: every input starts with the `harper`
 * block, the tool list is the same on every step, no loader or read-first sentence is left,
 * and the "Getting to know a new user" block reaches the early conversation unchanged.
 *
 * No database, model or network: the workspace reads an in-memory fixture.
 *   TSX_TSCONFIG_PATH=scripts/tsconfig.json node --import tsx scripts/harperInputSnapshot.ts [--print]
 */
process.env.OPENAI_API_KEY ||= "snapshot-not-a-real-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://127.0.0.1:1";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "snapshot-placeholder";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "snapshot-placeholder";
process.env.CAREER_AGENT_RUNTIME = "harper";

import { readFileSync } from "node:fs";

type Row = Record<string, any>;

const USER = "00000000-0000-4000-a000-000000000001";
const CONVERSATION = "00000000-0000-4000-a000-000000000002";
const ACME = "3f2a9c1b-0000-4000-a000-000000000003";
const NOW = new Date("2026-11-24T12:05:00Z");

/** Sentences the redesign removed; none may reach a Harper input (README 6.5, 11/24 user instructions). */
const BANNED: Array<[string, RegExp]> = [
  ["external-discovery-only check-in", /only external discovery|disabled by external recommendations|external recommendations off disables/i],
  ["read-first instruction", /read them first|Use the corresponding read tools|Read them with section=pool|Read saved label bodies with read_companies/i],
  ["capability or handbook loader", /load_career_capabilities|load_handbook|capability_catalog/],
  ["posting recheck", /verify (that )?the posting is (still )?open|backend verifies|Harper's backend (checks|verifies)/i],
  ["stale research trigger", /Summary last checked outside the cache window/i],
];

const context = (ref: number, fields: Row): Row => ({
  id: ref, talent_id: USER, ref, collection: "memory", label: null, key: null, importance: 2,
  source_refs: [{ type: "conversation_message" }], revision: 1, created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-20T00:00:00Z", deleted_at: null, company_workspace_id: null, ...fields,
});

function tables(): Record<string, Row[]> {
  return {
    talent_contexts: [
      context(1, { collection: "brief", label: "Desired role", key: "desired_role", content: "AI product manager", importance: null }),
      context(2, { collection: "brief", label: "Location", key: "location", content: "Seoul or remote", importance: null }),
      context(3, { content: "Led payments product at a fintech for 4 years", importance: 3, updated_at: "2026-11-21T00:00:00Z" }),
      context(4, { content: "Wants a team where research and product work together", importance: 3 }),
      context(5, { content: "Interviewed at Acme in 2024; liked the team", company_workspace_id: ACME, company: { company_name: "Acme" } }),
    ],
    company_workspace: [{ company_workspace_id: ACME, company_name: "Acme" }],
    talent_notes: [{
      id: "11111111-0000-4000-a000-000000000011", talent_id: USER, kind: "think", title: "Move to an AI product team",
      content: "Direction: AI PM roles at teams shipping model-backed products.\nSignals that would change this: an offer in payments with a clear AI mandate.",
      matching_id: null, company_workspace_id: null, source_refs: [], revision: 2,
      created_at: "2026-11-10T00:00:00Z", updated_at: "2026-11-22T00:00:00Z",
    }],
    talent_setting: [{ user_id: USER, is_onboarding_done: true, get_external_recommendation: true, get_internal_recommendation: true,
      periodic_interval_days: 3, recommendation_batch_size: 5, preferred_locale: "ko", profile_visibility: "open",
      blocked_companies: [], engagement_types: ["full_time"], status: "active" }],
    career_action_items: [],
    talent_opportunity_recommendation: [],
  };
}

type Scenario = {
  name: string;
  build: (events: typeof import("@/lib/career/events/builders")) => {
    event: import("@/lib/career/harper/types").HarperEvent;
    channel: import("@/lib/career/harper/types").HarperChannel;
    userChatTurnCount: number;
    onboardingActive?: boolean;
    signupFinished?: boolean;
    workBundle?: string[];
    expectSkills?: string[];
  };
};

const SCENARIOS: Scenario[] = [
  {
    name: "web chat · early conversation",
    build: events => ({
      event: events.buildChatMessageEvent({ messageId: 101, selectedMatchingId: null, timeZone: "Asia/Seoul" }),
      channel: "web_chat", userChatTurnCount: 2, expectSkills: ["first-conversation"],
    }),
  },
  {
    name: "first contact after signup",
    build: events => ({
      event: events.buildFirstContactEvent({ channel: "web_chat", signupFinished: true, hasWrittenBefore: false, materials: { resume: true, links: 1, selfIntro: false } }),
      channel: "web_chat", userChatTurnCount: 0, onboardingActive: true, expectSkills: ["first-conversation"],
    }),
  },
  {
    name: "periodic run",
    build: events => ({
      event: events.buildBackgroundRunEvent({
        id: "run-1", talent_id: USER, conversation_id: CONVERSATION, status: "handed_off", trigger: "career_schedule_due",
        created_at: NOW.toISOString(),
        trigger_payload: { sourceEvents: [{ sourceKind: "schedule", scheduleKey: "career_check_in", sourceId: "s1", intervalDays: 3,
          instruction: "Harper's default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up." }] },
      }, { everyDays: 3, timeZone: "Asia/Seoul" }),
      channel: "background", userChatTurnCount: 8,
      workBundle: ["## Candidates not yet recommended\n- [fixture] Acme · AI Product Manager (hiring)"],
      expectSkills: ["opportunity-search", "recommendation-writing"],
    }),
  },
  {
    name: "email reply",
    build: events => ({
      event: events.buildEmailReplyEvent({ subject: "Re: 이번 주 추천", attachments: [], thread: "> earlier mail", timeZone: "Asia/Seoul" }),
      channel: "email", userChatTurnCount: 9,
    }),
  },
  {
    name: "voice call opening",
    build: events => ({
      event: events.buildVoiceTurnEvent({ phase: "opening", preferredLocale: "ko", timeZone: "Asia/Seoul" }),
      channel: "voice", userChatTurnCount: 9,
    }),
  },
];

function tokens(text: string, count: (text: string) => number) {
  return count(text).toLocaleString("en-US");
}

async function main() {
  const print = process.argv.includes("--print");
  const [{ FakeAdmin }, { prepareHarperInput }, events, { countCareerTokens }, { resolveHarperTools }] = await Promise.all([
    import("@/lib/career/workspace/testSupport"),
    import("@/lib/career/harper/input"),
    import("@/lib/career/events/builders"),
    import("@/lib/career/modelInputFit"),
    import("@/lib/career/harper/tools/registry"),
  ]);
  const gettingToKnow = /## Getting to know a new user\n[^\n]+/.exec(readFileSync("src/lib/career/prompts/conversationPlan.ts", "utf8"))?.[0];
  const failures: string[] = [];
  for (const scenario of SCENARIOS) {
    const admin = new FakeAdmin(tables(), { read_open_career_forms: () => [] });
    const spec = scenario.build(events);
    const input = await prepareHarperInput({
      admin: admin.asClient(), userId: USER, conversationId: CONVERSATION,
      channel: spec.channel, runKind: spec.channel === "background" ? "background" : "chat",
      event: spec.event, locale: "ko", timeZone: "Asia/Seoul", requestTime: NOW,
      onboardingActive: spec.onboardingActive ?? false, userChatTurnCount: spec.userChatTurnCount,
      signupFinished: spec.signupFinished ?? true, replyId: `snapshot:${scenario.name}`,
      workBundle: spec.workBundle,
      workspaceDeps: { now: () => NOW, embed: async () => null, opportunityHistory: async () => [] },
    });
    const text = input.blocks.map(block => block.text).join("\n\n");
    const fail = (message: string) => failures.push(`${scenario.name}: ${message}`);
    if (input.blocks[0]?.key !== "harper") fail(`first block is ${input.blocks[0]?.key ?? "missing"}`);
    for (const [label, pattern] of BANNED) if (pattern.test(text)) fail(`${label}: ${pattern.exec(text)?.[0]}`);
    const again = resolveHarperTools({ channel: spec.channel, delegated: false }).names;
    const offered = input.toolNames.filter(name => again.includes(name));
    if (offered.join(",") !== input.toolNames.join(",")) fail("tool list changed between steps");
    for (const skill of spec.expectSkills ?? []) if (!input.skills.includes(skill as never)) fail(`skill ${skill} not up front`);
    if (input.skills.includes("first-conversation") && gettingToKnow && !text.includes(gettingToKnow))
      fail("Getting to know a new user block is not the conversationPlan.ts text");
    console.log(`\n## ${scenario.name} · ${spec.channel}`);
    for (const block of input.blocks)
      console.log(`- ${block.key.padEnd(14)} ${String(block.text.length).padStart(7)} chars · ${tokens(block.text, countCareerTokens).padStart(6)} tokens${block.cacheable ? " · cached" : ""}${block.placement ? ` · ${block.placement}` : ""}`);
    console.log(`- tools          ${String(input.metrics.toolChars).padStart(7)} chars · ${input.toolNames.length} tools`);
    console.log(`- skills up front: ${input.skills.join(", ") || "none"}`);
    if (print) console.log(`\n${text}\n`);
  }
  if (failures.length) {
    console.error(`\n${failures.length} contract failure(s):\n${failures.map(line => `- ${line}`).join("\n")}`);
    process.exit(1);
  }
  console.log("\nAll Harper inputs meet the contract.");
}

void main().catch(error => {
  console.error(error);
  process.exit(1);
});
