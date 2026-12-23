/**
 * Assembles one Harper call (docs/harper-redesign/implementation-plan-ko.md B5).
 *
 * Order: harper, skills_index, event_channel ‖ workspace ‖ event, work_bundle
 * (‖ = cache breakpoint, promptCaching.ts). The first prefix is the same for everyone on a
 * channel; the second holds this person's files and changes only when a file does. The blocks and the tool list stay fixed
 * for the whole reply; writes reach the model as tool results and the next reply
 * reads the files again.
 */
import "@/lib/llm/registerMarkdownText";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import type { CareerConversationVersion } from "@/lib/career/conversationVersion";
import type { CareerRecommendationPace } from "@/lib/career/recommendationPace";
import type { CareerDevSkill } from "@/lib/career/devSkill";
import type { CareerPromptExperiment } from "@/lib/career/prompts/promptExperiment";
import { buildHarperPrompt } from "@/lib/career/prompts/mainPrompts";
import { connectionReplyCheck } from "@/lib/career/prompts/textChatDisplay";
import { EARLY_USER_MESSAGE_COUNT } from "@/lib/career/prompts/conversationPlan";
import { getCareerPromptLanguageName, normalizeCareerPromptLocale } from "@/lib/career/promptLocale";
import { renderChannelRules, renderReplyCheck, renderEvent } from "@/lib/career/events";
import { renderSkillBodies, renderSkillsIndex, skillsForEvent, type SkillName } from "@/lib/career/skills";
import { connectionsOn } from "@/lib/connections/store";
import { connectionsOpenWork, requestsToWeigh, type OpenWork } from "@/lib/career/workspace/adapters/connections";
import { isPersonalMailAddress } from "@/lib/gtmPlays/personalMail";
import {
  OffloadStore,
  WorkspaceSession,
  readWorkspaceCore,
  renderWorkspaceCore,
  type WorkspaceScope,
} from "@/lib/career/workspace";
import type { TalentContextSourceRef } from "@/lib/talentOnboarding/talentContexts";
import { resolveHarperTools, TOOL_NAME_ALIASES } from "./tools/registry";
import { REPLY_TOOL } from "./tools/reply";
import type {
  HarperBlock,
  HarperChannel,
  HarperCheckpointState,
  HarperEvent,
  HarperRunKind,
  HarperWorkTarget,
} from "./types";

export type PrepareHarperInputArgs = {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  channel: HarperChannel;
  runKind: HarperRunKind;
  event: HarperEvent;
  locale: string | null;
  timeZone: string;
  requestTime: Date;
  version?: CareerConversationVersion;
  /** The person's chat splits a reply into bubbles on [[bubble]]; offered to a chat reply only. */
  messageBubbles?: boolean;
  /** How Harper goes about recommending (dev controls); unset is the default pace. */
  recommendationPace?: CareerRecommendationPace;
  onboardingActive: boolean;
  userChatTurnCount: number;
  /** False while the person has not finished the signup form. */
  signupFinished?: boolean;
  delegated?: boolean;
  /** The reply this input belongs to; offloaded results are named under it. */
  replyId?: string;
  /** State a resumed reply carried on its checkpoint. */
  resume?: HarperCheckpointState;
  promptExperiment?: CareerPromptExperiment;
  emailMode?: "reply" | "outbound";
  voiceMode?: "default" | "focused" | "mock";
  /** The goal the runtime already knows this work is about (a goal note id or path). */
  activeGoal?: string;
  workspaceProfile?: NonNullable<Parameters<typeof readWorkspaceCore>[1]>["profile"];
  /**
   * Outside text this input already carries (a company's message, mail from someone else, the mailbox). What the run
   * writes into USER.md and companies/ carries these sources and waits unconfirmed, as after reading mail or a page
   * with a tool (redesign README 6.2, 6.8 4; OpenClaw: the server, not the model, says where a memory came from).
   */
  externalSources?: readonly TalentContextSourceRef[];
  /** Facts the runtime already holds for this kind of work (search notes, candidates, delegated work). */
  workBundle?: readonly string[];
  /** Skills the runtime knows this work needs beyond the event table (redesign.json `extras`). */
  skillExtras?: readonly string[];
  /** Server-authorized skill selected for this input, not a conversation setting. */
  devSkills?: readonly CareerDevSkill[];
  /**
   * The person reads this reply live and the chat model writes no text beside its calls (OpenAI Responses): the reply
   * is offered as a call (tools/reply.ts).
   */
  replyCall?: boolean;
  /** A channel adapter's allow list (old or new tool names). An empty list offers no tools. */
  allowedToolNames?: readonly string[] | null;
  /** Tools a channel leaves out for this call. */
  excludeToolNames?: readonly string[];
  /** The workspace block's text when a call must not see the person's files (a mock interview sees only the profile). */
  workspaceText?: string;
  /** Replaces the workspace's readers and executors (tests and scripts only). */
  workspaceDeps?: WorkspaceScope["deps"];
};

export type HarperInput = {
  blocks: HarperBlock[];
  tools: TalentChatTool[];
  toolNames: string[];
  workspace: WorkspaceSession;
  offloads: OffloadStore;
  skills: SkillName[];
  /** The skills this work brought, without the ones every web chat input carries. */
  workSkills?: SkillName[];
  /** A web chat reply the person sees as it is written (not a delegated run): a form it saves shows at its end. */
  liveChat: boolean;
  metrics: { systemChars: number; toolChars: number; coreTokens: number };
};

/** Skills whose bodies every web-chat input carries (see prepareHarperInput). */
export const WEB_CHAT_CORE_SKILLS = ["opportunity-search", "recommendation-writing"] as const satisfies readonly SkillName[];
/** The same for a person with connections on (src/lib/connections), after the ones above. */
export const CONNECTIONS_WEB_CHAT_SKILLS = ["people-request", "hiring", "asks"] as const satisfies readonly SkillName[];

/**
 * The first message leans by the address they signed up with: people who join from a company address more often
 * came to find someone (skills: first-conversation, "More than jobs"). A fact, added only with connections on.
 */
async function withSignupMailFact(admin: PrepareHarperInputArgs["admin"], userId: string, event: HarperEvent): Promise<HarperEvent> {
  const { data } = await (admin.from("talent_users" as never) as any).select("email").eq("user_id", userId).maybeSingle()
    .then((result: { data: { email?: unknown } | null }) => result, () => ({ data: null }));
  const email = typeof data?.email === "string" ? data.email.trim() : "";
  const domain = email.includes("@") ? email.slice(email.lastIndexOf("@") + 1).toLowerCase() : "";
  if (!domain) return event;
  const fact = isPersonalMailAddress(email)
    ? "They signed up with a personal mail address."
    : `They signed up with a mail address at ${domain}, which is not a personal mail provider: an organization's address, usually their company's (a school's when the domain is one).`;
  return { ...event, facts: [...event.facts, fact] };
}

/**
 * What the default periodic run is for when the person has connections: its event says so, because that is where the
 * run decides what to do (events/builders.ts, 2026-11-27). It replaces the event's own words. Added after them, the
 * base stayed "postings, about three" and a request came as an addition "in the same email": a paid hour on exactly
 * what the person does stood last, under two companies with nothing open (2026-12-22). The requests themselves stand
 * beside the candidates for the same reason (requestsToWeigh); the methods stay in the asks skill, which comes with
 * the run. Filling an unwritten MATCHING.md is this run's job and is said here, not in the skill: said in the skill, a
 * chat turn about something else stopped to fill the file (2026-12-22).
 * The base is what the person is with Harper for, not the job market for everyone: someone who came to hire or for
 * paid work beside their job is not helped by postings every few days (호진 2026-12-22, "가입자들이 꼭 전부 이직이
 * 목표인게 아냐"). harper.md and the proactive-contact skill say the same to these people
 * (prompts/connections/default-run.md, skills/connectionsVariant.ts).
 */
const PERIODIC_WITH_CONNECTIONS = `Harper's default periodic run for this person came due. Nobody asked for this run: it is you thinking of them on your own, and its job is to bring them what they would be gladdest to hear of now. What that is depends on what they are with you for: a job, now or when the right one appears; paid work beside the job they have; someone to hire or to work with; people in their field. Their files say which: what they told you to bring is in \`MATCHING.md\`, what they asked you to find is in their requests, and how they took what you brought before is in the record. Where they have said nothing yet, go by who they are, and let the email ask it with one question a tap answers.
It comes from four places, weighed against each other: the job market; what other people ask through you, which is an opportunity for them like a posting; what they asked you to find, where it stands and what would move it; and what they need from others but have not asked for.
- Someone who would take a job: the job market is part of every run. You keep exploring it for them so they don't miss a good opportunity, and the email carries your best finds, usually up to about three, whether or not they have answered you yet.
- Someone who is with you for something else: the run is for that, not for postings. A posting reaches them only when it is good enough that a person who is not looking would still want to know, and the email says that is why it is there. With nothing worth their time, the run ends without an email, and its final text says what you looked at.
The email leads with the one thing that helps them most, wherever it comes from; one strong thing stands better alone than above weak ones. Only a long stretch with no action from them (about four weeks) changes how often you write, and they hear of the change before it is made (proactive-contact).
- What other people ask: the requests they could answer are listed with this run's candidates. Say that it is something a person asked for and not a job (asks).
- What they need from others: when their files say somebody is missing (a colleague who left, a role still open, work they carry alone), the email offers to look for that person, as your suggestion and with that reason, unless they already passed that offer over.
- While \`MATCHING.md\` is unwritten, write it in this run from who they are: which requests from other people they would welcome (a paid hour of advice, side work, a talk, someone to mentor), as your inference. That is how the right request finds them later; left empty, they are found by their profile alone. Other people's side reads that file, so nothing they told only you goes in it: not that they are looking, nor how things are at their company.`;

/**
 * The message with the first search's results, for a person with connections: the search is of the job market, and
 * these people are not all with Harper for a job. The run may end without a message (first-conversation says for
 * whom); while a reply was required, a founder who signed up to hire got a posting to apply to within minutes
 * (2026-12-22).
 */
const withFirstResults = (event: HarperEvent): HarperEvent => event.scenario === "first_recommendations" ? {
  ...event, replyExpected: false,
  summary: "Their first search after signup has run. Whether its results go to them now, in a message of their own, follows your first message to them (first-conversation): when it asked what they came for and they have not answered, the results wait for that answer.",
} : event;

const isDefaultRun = (event: HarperEvent) => event.kind === "periodic_run" && event.scenario === "checkin";

const withConnectionsPeriodic = (event: HarperEvent): HarperEvent =>
  isDefaultRun(event) ? { ...event, summary: PERIODIC_WITH_CONNECTIONS } : event;

const ORDER: HarperBlock["key"][] = ["harper", "skills_index", "event_channel", "workspace", "event", "work_bundle", "resumed_work", "reply_check"];

/** harper, skills_index, event_channel ‖ workspace ‖ event, work_bundle (‖ = cache breakpoint). */
export function orderHarperBlocks(blocks: HarperBlock[]): HarperBlock[] {
  return [...blocks].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
}

/**
 * Tools a channel's allow list admits: the new name itself, or every old name the tool replaced.
 * A tool that also does something the list leaves out (an outward action, say) stays out.
 */
export function filterHarperTools(
  tools: readonly TalentChatTool[],
  args: { allowedToolNames?: readonly string[] | null; excludeToolNames?: readonly string[]; legacyNames?: (name: string) => readonly string[] },
) {
  const exclude = new Set(args.excludeToolNames ?? []);
  const allowed = Array.isArray(args.allowedToolNames)
    ? new Set(args.allowedToolNames.map(name => String(name ?? "").trim()).filter(Boolean))
    : null;
  return tools.filter(tool => {
    const name = tool.function.name;
    if (exclude.has(name)) return false;
    if (!allowed) return true;
    if (allowed.has(name)) return true;
    const legacy = args.legacyNames?.(name) ?? [];
    return legacy.length > 0 && legacy.every(old => allowed.has(old));
  });
}

/** The first contact, the early conversation, or a stated kind of work brings skill bodies up front. */
export function harperSkillsForInput(args: Pick<PrepareHarperInputArgs, "event" | "channel" | "runKind" | "onboardingActive" | "userChatTurnCount" | "skillExtras" | "signupFinished" | "devSkills">): SkillName[] {
  const firstContact = args.event.kind === "first_contact" ||
    (args.channel !== "voice" && !args.onboardingActive && args.userChatTurnCount === 0 && args.event.kind !== "delegated_task");
  const earlyConversation = args.channel === "web_chat" && args.runKind === "chat" &&
    args.userChatTurnCount <= EARLY_USER_MESSAGE_COUNT;
  const skills = skillsForEvent(args.event, {
    firstContact, earlyConversation, extras: args.skillExtras,
    signupUnfinished: args.signupFinished === false,
  });
  return [...new Set<SkillName>([...skills, ...(args.channel === "web_chat" ? args.devSkills ?? [] : [])])];
}

async function renderCore(scope: WorkspaceScope, workspace: WorkspaceSession, options: Parameters<typeof readWorkspaceCore>[1]) {
  try {
    const core = await readWorkspaceCore(scope, options);
    // Files the input shows whole count as read to the end, so a whole-file write can name their revision.
    workspace.noteCoreRead(core);
    return { text: renderWorkspaceCore(core), tokens: core.files.reduce((sum, file) => sum + file.tokens, 0) };
  } catch (error) {
    console.warn("[harper-input] workspace core unavailable", {
      userId: scope.userId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { text: "The workspace files could not be read for this reply; what they hold is unknown here.", tokens: 0 };
  }
}

export async function prepareHarperInput(
  args: PrepareHarperInputArgs,
  work?: Promise<{ activeGoal?: string; sections: readonly string[] }>,
): Promise<HarperInput> {
  const locale = normalizeCareerPromptLocale(args.locale);
  const offloads = new OffloadStore(args.replyId ?? crypto.randomUUID(), args.resume?.offloads ?? []);
  // Requests, asks and rooms (src/lib/connections) exist only for people who have them turned on. Whether this
  // person does is read alongside the workspace, so the reads below start without waiting for it. For everyone
  // else nothing differs: the same prompt, skills index, tool list and files as before.
  const connectionsRead = connectionsOn(args.admin, args.userId).catch(error => {
    console.warn("[harper-input] connections flag unavailable", { userId: args.userId, error: error instanceof Error ? error.message : String(error) });
    return false;
  });
  const scope: WorkspaceScope = {
    admin: args.admin,
    userId: args.userId,
    conversationId: args.conversationId,
    locale,
    timeZone: args.timeZone,
    runKind: args.runKind,
    ...(args.event.theirWord ? { theirWord: true } : {}),
    ...(args.channel === "web_chat" && args.runKind === "chat" && !args.delegated ? { inlineViews: true } : {}),
    ...(args.recommendationPace ? { recommendationPace: args.recommendationPace } : {}),
    provenance: { externalRead: Boolean(args.externalSources?.length), sourceRefs: (args.externalSources ?? []).map(source => ({ ...source })) },
    ...(args.workspaceDeps ? { deps: args.workspaceDeps } : {}),
  };
  const workspace = new WorkspaceSession(scope, { offloads, ledger: args.resume?.readLedger });
  // A resumed reply keeps the workspace it started with; the files it changed since are in its transcript.
  const workspaceText = args.workspaceText ?? args.resume?.workspace;
  const coreRead = workspaceText !== undefined ? Promise.resolve({ text: workspaceText, tokens: 0 }) : renderCore(scope, workspace, {
    activeGoal: work ? work.then(context => args.activeGoal ?? context.activeGoal) : args.activeGoal,
    profile: args.workspaceProfile,
    connections: connectionsRead,
  });
  const connections = await connectionsRead;
  // The session reads this from the scope when it lists, reads and writes; all of that comes after this point.
  if (connections) scope.connections = true;
  // In web chat the recommending skills are part of the cached start of every input: a request for opportunities
  // can come in any words, and reading them first took a model step of 11-16 seconds on every such request
  // (2026-12-01: earlier replies' reads are not in the conversation, so each request read them again).
  // With connections on, how to find someone for them, how to hire for them and how to treat a request that reached
  // them are there too: each can come up in any words, and the reply is where a yes or a new request is taken.
  const coreSkills: SkillName[] = args.channel === "web_chat" && !args.delegated
    ? [...WEB_CHAT_CORE_SKILLS, ...(connections ? CONNECTIONS_WEB_CHAT_SKILLS : [])] : [];
  // Outside web chat those come with a run when the person has something open on that side, and everywhere how to talk
  // about the people of a hire once there are some (hiring-people). A first contact
  // also learns which kind of mail address they signed up with.
  let openWork: OpenWork = { requests: false, hires: false, shown: false, asks: false };
  let event = args.event;
  let requests = "";
  if (connections) {
    [openWork, event, requests] = await Promise.all([
      args.delegated ? openWork : connectionsOpenWork(scope).catch(() => openWork),
      args.event.kind === "first_contact" ? withSignupMailFact(args.admin, args.userId, withFirstResults(args.event)) : withConnectionsPeriodic(args.event),
      // The first search's results come with them too: a new member's page has no open request until one is put there.
      isDefaultRun(args.event) || args.event.scenario === "first_recommendations" ? requestsToWeigh(scope).catch(() => "") : "",
    ]);
  }
  const named = [...new Set<SkillName>([
    ...harperSkillsForInput(args),
    ...(openWork.requests ? ["people-request" as const] : []),
    ...(openWork.hires ? ["hiring" as const] : []),
    ...(openWork.shown ? ["hiring-people" as const] : []),
    ...(openWork.asks ? ["asks" as const] : []),
  ])];
  // Whom to ask and what to do when a request has gone quiet is read where the tools for it are: in a run without the
  // person who asked. A reply to them does not carry it (skills/registry.ts HIDDEN_SKILL_NAMES).
  const skills = [...named, ...(args.channel === "background" && named.includes("people-request") ? ["people-search" as const] : [])]
    .filter(name => !coreSkills.includes(name));
  const [core, bundle] = await Promise.all([
    coreRead,
    (work ?? Promise.resolve(undefined)).then(context => buildWorkBundle({
      scope, targets: args.event.targets ?? [], skills, sections: [requests, ...(context?.sections ?? args.workBundle ?? [])],
      pace: args.recommendationPace, connections,
      // Who to contact at a company comes with it when the person themselves asked about it (the company card's button,
      // a role they named); scheduled and background runs read companies without it.
      contacts: args.event.kind === "user_message" || args.event.kind === "voice_turn",
    })),
  ]);
  const candidates: HarperBlock[] = [
    {
      key: "harper",
      text: buildHarperPrompt({
        outputLanguage: getCareerPromptLanguageName(locale),
        promptExperiment: args.promptExperiment,
        conversationVersion: args.version,
        recommendationPace: args.recommendationPace,
        connections,
      }),
      cacheable: true,
    },
    {
      key: "skills_index",
      text: [renderSkillsIndex(args.recommendationPace, connections), coreSkills.length ? renderSkillBodies(coreSkills, args.recommendationPace, connections) : ""]
        .filter(Boolean).join("\n\n"),
      cacheable: true,
    },
    { key: "workspace", text: core.text, cacheable: true },
    {
      key: "event_channel",
      text: renderChannelRules(args.channel, {
        locale,
        version: args.version ?? "professional",
        onboardingActive: args.onboardingActive,
        emailMode: args.emailMode,
        voiceMode: args.voiceMode,
        signupFinished: args.signupFinished,
        delegated: args.delegated,
        bubbles: Boolean(args.messageBubbles) && args.runKind === "chat",
        connections,
      }),
      cacheable: true,
    },
    // These change on every reply, so transports with explicit cache breakpoints send them after the
    // conversation. What woke the reply, what it starts from and the check on the outgoing reply stay where the reply
    // began, read once. Appended after the latest tool results on every step, the check read as a new request: a
    // return to Career with nothing to say wrote "the system instruction above asks me to write a reply" into the
    // chat (2026-12-01~04).
    { key: "event", text: renderEvent(event, args.requestTime, args.timeZone), cacheable: false, placement: "turn_start" },
    { key: "work_bundle", text: bundle, cacheable: false, placement: "turn_start" },
    // The memory review and a delegated run send nothing to the person (their final text is a record or a report),
    // and both must keep what is still unknown, so the check on an outgoing reply doesn't belong in them.
    { key: "reply_check", text: args.event.kind === "memory_review" || args.delegated ? "" : [
      renderReplyCheck(args.channel, args.recommendationPace),
      connections && args.channel !== "voice" ? connectionReplyCheck(getCareerPromptLanguageName(locale)) : "",
    ].filter(Boolean).join("\n"), cacheable: false, placement: "turn_start" },
  ];
  const blocks = orderHarperBlocks(candidates.filter(block => block.text.trim()));
  const resolved = resolveHarperTools({ channel: args.channel, delegated: Boolean(args.delegated), connections });
  const tools = [...filterHarperTools(resolved.tools, {
    allowedToolNames: args.allowedToolNames,
    excludeToolNames: args.excludeToolNames,
    legacyNames: harperLegacyNames,
  }), ...(args.replyCall && args.channel === "web_chat" && args.runKind === "chat" && !args.delegated ? [REPLY_TOOL] : [])];
  return {
    blocks,
    tools,
    toolNames: tools.map(tool => tool.function.name),
    workspace,
    offloads,
    skills: [...coreSkills, ...skills],
    /** The skills this work brought (the always-present web chat ones aside); work it hands off starts with them. */
    workSkills: skills,
    liveChat: args.channel === "web_chat" && !args.delegated,
    metrics: {
      systemChars: blocks.reduce((sum, block) => sum + block.text.length, 0),
      toolChars: JSON.stringify(tools).length,
      coreTokens: core.tokens,
    },
  };
}

/** Old names a Harper tool replaced (TOOL_NAME_ALIASES maps old → new). */
export function harperLegacyNames(name: string): readonly string[] {
  return Object.entries(TOOL_NAME_ALIASES).filter(([, next]) => next === name).map(([old]) => old);
}

/** Skill bodies the work needs, then the facts the runtime already holds for it: the roles the event names
 * (with their employers' cards) and, in a message from the person, the companies it names, when no caller already
 * brought them, and the caller's sections. */
export async function buildWorkBundle(args: {
  scope: WorkspaceScope;
  targets: HarperWorkTarget[];
  skills: SkillName[];
  sections?: readonly string[];
  pace?: CareerRecommendationPace;
  /** Include the people found to contact at these companies. */
  contacts?: boolean;
  /** The person has connections on: their skills are the ones written for that (skills/registry.ts). */
  connections?: boolean;
}): Promise<string> {
  const sections = (args.sections ?? []).map(section => section.trim()).filter(Boolean);
  const skills = args.skills.length ? renderSkillBodies(args.skills, args.pace, args.connections) : "";
  // Application work starts from the posting's application form when its hiring system publishes one, so whether it
  // can be prepared right here is known before the first step (design 10), and from their resume, so whether it needs
  // reworking for this posting is too (design 10.7: the reply that didn't read it never asked).
  const application = args.skills.includes("application");
  const [roleFacts, companyFacts, resume] = await Promise.all([
    targetRoleFacts(args.scope, args.targets, sections, { applicationForm: application, contacts: args.contacts }).catch(() => ""),
    args.contacts ? targetCompanyFacts(args.scope, args.targets, sections).catch(() => "") : "",
    application ? primaryResumeText(args.scope, args.targets).catch(() => "") : "",
  ]);
  return [skills, roleFacts, companyFacts, resume, ...sections].filter(Boolean).join("\n\n");
}

/**
 * Whether the turn names what the application work is for: a role, a recommendation, or a company from its card's
 * button (연락하기 / 지원하기), whose note to the people there is written from the same resume (2026-12-13).
 */
export const namesApplicationTarget = (targets: readonly HarperWorkTarget[]) =>
  targets.some(target => target.kind === "role" || target.kind === "recommendation" || target.kind === "company");

/** Their primary resume as `read` shows it, for application work on a role or company the turn is about. */
async function primaryResumeText(scope: WorkspaceScope, targets: HarperWorkTarget[]) {
  if (!namesApplicationTarget(targets)) return "";
  const { documentPath, documentsAdapter, readDocumentRows } = await import("@/lib/career/workspace/adapters/profile");
  const rows = await readDocumentRows(scope, { limit: 20 });
  const primary = rows.find(row => row.is_primary && row.kind === "resume") ?? rows.find(row => row.kind === "resume");
  if (!primary) return "";
  const file = await documentsAdapter.read(scope, documentPath(primary));
  return [`Their resume (${file.path}):`, file.header, file.text].filter(Boolean).join("\n");
}

async function targetRoleFacts(
  scope: WorkspaceScope, targets: HarperWorkTarget[], sections: readonly string[], options: { applicationForm?: boolean; contacts?: boolean },
) {
  if (!targets.some(target => target.kind === "role" || target.kind === "recommendation")) return "";
  const { readRoleContextBundle, targetRoleIds } = await import("./roleBundle");
  const ids = (await targetRoleIds(scope.admin, scope.userId, targets))
    // A caller that already put a role's context in (a daily run's sources) isn't repeated.
    .filter(id => !sections.some(section => section.includes(`roleId: ${id}`)));
  return ids.length ? readRoleContextBundle(scope.admin, scope.userId, ids, options) : "";
}

/**
 * The companies the person's message is about (a company opportunity's 지원하기 / 연락하기 button), each with the card
 * read_companies shows, the people found to contact there and its open postings with their role IDs, so the turn
 * starts from the company instead of reading it.
 */
async function targetCompanyFacts(scope: WorkspaceScope, targets: HarperWorkTarget[], sections: readonly string[]) {
  const ids = [...new Set(targets.filter(target => target.kind === "company").map(target => target.id))]
    .filter(id => !sections.some(section => section.includes(`company ${id}`)));
  if (!ids.length) return "";
  const [{ readCompanyCards, formatCompanyCard, indentLines }, { readCompanyOpenRoles, formatCompanyOpenRoles }] = await Promise.all([
    import("@/lib/career/companies/card"), import("@/lib/career/companies/openRoles"),
  ]);
  const [cards, open] = await Promise.all([
    readCompanyCards(scope.admin, ids, { userId: scope.userId, contacts: true }),
    readCompanyOpenRoles(scope.admin, ids, { userId: scope.userId }).catch((error: unknown) => {
      console.warn("[harper-input] open postings unavailable", error instanceof Error ? error.message : String(error));
      return undefined;
    }),
  ]);
  return ids.flatMap(id => {
    const card = cards.get(id);
    return card ? [[
      `${card.name || id} · company ${id}`,
      indentLines(formatCompanyCard(card)),
      card.contacts ? "" : "  People to contact: none found yet.",
      card.site && `  Site: ${card.site}`,
      open ? indentLines(formatCompanyOpenRoles(open.get(id))) : "",
    ].filter(Boolean).join("\n")] : [];
  }).join("\n\n");
}
