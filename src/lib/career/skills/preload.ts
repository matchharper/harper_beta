/**
 * Skills put in the input from the start because the runtime already knows the kind of work
 * (research_notes/harper-agent-redesign/README.md 6.1 item 6 and 6.4). The tables copy the
 * skill columns of src/lib/ops/careerLlmMap/redesign.json; preload.test.ts keeps them equal.
 */
import type { HarperEvent } from "@/lib/career/harper/types";
import { CONNECTION_SKILL_NAMES, SKILL_NAMES, type SkillName } from "./registry";

/** redesign.json `scenarios[].skills`: the event's scenario names the work. */
export const SCENARIO_SKILLS: Readonly<Record<string, readonly SkillName[]>> = {
  company_contact: ["follow-through"],
  company_intro: ["recommendation-writing"],
  company_reply: ["follow-through"],
  talent_selection: ["recommendation-writing"],
  checkin: ["opportunity-search", "recommendation-writing", "proactive-contact"],
  closures: ["follow-through"],
  appointment: ["follow-through", "interview"],
  introduction_waiting: ["follow-through"],
  voice_onboarding: ["first-conversation"],
  voice_mock: ["interview"],
  voice_end_onboard: ["first-conversation"],
  kickoff: ["first-conversation", "recommendation-writing"],
  first_recommendations: ["first-conversation", "recommendation-writing"],
  onboarding_chat: ["first-conversation"],
  defer: ["first-conversation"],
  onboarding_done: ["first-conversation", "recommendation-writing"],
  email_onboarding: ["first-conversation"],
  email_profile: ["first-conversation"],
  gmail: ["inbox-review"],
  legacy_contact: ["outreach"],
  meeting_invite: ["follow-through"],
  search_external: ["opportunity-search", "recommendation-writing"],
  search_internal: ["recommendation-writing"],
  search_engine: ["opportunity-search", "recommendation-writing"],
  company_research: ["company-research"],
  resume_suggestions: ["resume"],
  application_draft: ["application"],
  join_company: ["opportunity-access", "application", "outreach"],
  application_browser: ["application"],
  delivery_retry: ["proactive-contact"],
  // News from another person about a request (src/lib/connections; only people who have connections on).
  connection_ask: ["asks"],
  connection_request: ["people-request"],
  connection_hire: ["hiring", "hiring-people"],
  connection_category: ["categories", "opportunity-search", "recommendation-writing"],
  // Writing to whoever posted found work is asking a person by their address: the asking side's skill covers it.
  connection_found: ["people-request"],
  memory_review: ["memory-review", "action-items"],
  return: ["action-items"],
};

/** redesign.json `extras[].skill`: a fact the event carries, such as a reaction or a return after a while. */
export const EXTRA_SKILLS: Readonly<Record<string, SkillName>> = {
  return: "first-conversation",
  return_onboarding: "first-conversation",
  feedback_internal: "recommendation-writing",
  feedback_external: "recommendation-writing",
  feedback_empty: "opportunity-search",
  coaching: "career-coaching",
  onboarding_card: "first-conversation",
  email_profile: "first-conversation",
  mock_plan: "interview",
  resume_policy: "resume",
  // A periodic run that shows a stalled step brings that work's skill (redesign README 6.10).
  stall_interested: "application",
  stall_interested_route: "opportunity-access",
  stall_prepared: "application",
  stall_no_reply: "follow-through",
  stall_connected: "follow-through",
  // A return with steps waiting on them (a company's request, a Harper-connected opportunity) brings how to move them.
  return_waiting: "follow-through",
};

/** redesign.json `aux[].skill`: a separate model call that now runs as a Harper turn. */
export const AUX_SKILLS: Readonly<Record<string, SkillName>> = {
  kickoff: "first-conversation",
  defer: "first-conversation",
  mock: "interview",
  email_first: "first-conversation",
  email_signup: "first-conversation",
  contact_draft: "outreach",
  meeting_invite: "follow-through",
  meeting_select: "follow-through",
  worker_plan: "opportunity-search",
  external_plan: "opportunity-search",
  external_summary: "recommendation-writing",
  external_rank: "recommendation-writing",
  company_research: "company-research",
  application_suggest: "resume",
  application_draft: "application",
};

export type SkillPreloadContext = {
  /** The person has not written to Harper yet, and this is not a call. */
  firstContact: boolean;
  /** Web chat within the person's first few messages (EARLY_USER_MESSAGE_COUNT in conversationPlan.ts). */
  earlyConversation: boolean;
  /** Other redesign.json keys (`extras` or `aux`) this turn carries besides the event's scenario. */
  extras?: readonly string[];
  /** The person left the signup form unfinished. */
  signupUnfinished?: boolean;
};

/** Index order: the ordinary skills, then the ones only people with connections have. */
const ORDERED: readonly SkillName[] = [...SKILL_NAMES, ...CONNECTION_SKILL_NAMES];

function own<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * The event's scenario and each extra key are looked up in all three tables; a key names the same
 * situation wherever redesign.json uses it. first-conversation also comes with the first contact,
 * the early conversation and an unfinished signup. Deduplicated, in index order.
 */
export function skillsForEvent(
  event: Pick<HarperEvent, "kind" | "scenario">,
  context: SkillPreloadContext,
): SkillName[] {
  const wanted = new Set<SkillName>();
  for (const key of [event.scenario, ...(context.extras ?? [])]) {
    // A skill named directly (the skills a delegated run inherits from the reply that handed it the work).
    if ((ORDERED as readonly string[]).includes(key)) wanted.add(key as SkillName);
    for (const name of own(SCENARIO_SKILLS, key) ?? []) wanted.add(name);
    for (const name of [own(EXTRA_SKILLS, key), own(AUX_SKILLS, key)]) if (name) wanted.add(name);
  }
  if (context.firstContact || context.earlyConversation || context.signupUnfinished) wanted.add("first-conversation");
  return ORDERED.filter(name => wanted.has(name));
}
