/**
 * What a Career turn knows before the model runs, turned into a Harper request: the channel,
 * the event that woke Harper, and the facts this kind of work already has
 * (docs/harper-redesign/implementation-plan-ko.md B4, B5).
 *
 * Callers that know the event (a background run, an email reply, a return to Career, a call)
 * build it with the event builders and pass it; ordinary chat input is read from the message rows.
 */
import type { TalentAdminClient, TalentMessageRow } from "@/lib/talentOnboarding/server";
import { CAREER_FIRST_RECOMMENDATIONS_TRIGGER, type CareerBackgroundInvocation, type CareerBackgroundRun } from "@/lib/career/background/types";
import type { CareerCoachingActivity } from "@/lib/career/careerCoachingActivitySchema";
import type { CareerConversationVersion } from "@/lib/career/conversationVersion";
import type { CareerRecommendationPace } from "@/lib/career/recommendationPace";
import type { CareerPromptExperiment } from "@/lib/career/prompts/promptExperiment";
import type { CareerPromptOpportunityStatus, CareerPostOnboardingContext } from "@/lib/career/prompts/types";
import type { HarperTurnRequest } from "@/lib/career/agentTurnRuntime.server";
import { formatCareerCoachingSnapshot } from "@/lib/career/prompts/cases/coachingPrompts";
import { CAREER_CONVERSATION_STARTER_IDS, type CareerConversationStarterId } from "@/lib/career/prompts/conversationStarters";
import { parseCareerFormResponses } from "@/lib/career/forms/schema";
import { approvalSubmitsApplication, looksLikeApplicationStart } from "@/lib/shareLinks/formGuard";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";
import { extractCareerOpportunityMentions } from "@/lib/career/opportunityMentionText";
import { readMessageReplyTo, readViewedDocument } from "@/lib/career/chatMessageContext";
import { exploreCardSnapshotSchema } from "@/lib/career/explore/types";
import {
  buildBackgroundRunEvent,
  buildButtonEvent,
  buildChatMessageEvent,
  buildFirstContactEvent,
  buildFormAnswerEvent,
  dailySourceScenarios,
  type BackgroundRunEventExtra,
  type ChatMessageEventInput,
} from "@/lib/career/events/builders";
import { formatEventTime } from "@/lib/career/events/render";
import type { HarperChannel, HarperEvent, HarperRunKind } from "./types";
import { careerDevSkillsForMessages } from "../devSkill";

export type HarperChatTurnFacts = {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  /** "voice" when the turn runs inside a call; otherwise text. */
  requestChannel: "chat" | "voice";
  /** A channel adapter (email) runs this turn. */
  adapter?: { channel: "email"; emailMode?: "reply" | "outbound" } | null;
  backgroundInvocation?: CareerBackgroundInvocation;
  /** The background run row, when this turn is one (the event is built from it). */
  backgroundRun?: CareerBackgroundRun | null;
  /** More facts for that event: the periodic interval, a company's introduction request. */
  backgroundExtra?: Partial<BackgroundRunEventExtra>;
  /** A background run that continues a live chat rather than working for later. */
  isConversationContinuation: boolean;
  sourceMessage: TalentMessageRow | null;
  /** Messages the durable inbox delivers to this reply (several when the person wrote more than once). */
  inboxMessages?: readonly TalentMessageRow[];
  /** The caller's event, when it knows what woke Harper better than the message rows do. */
  event?: HarperEvent | null;
  /** Facts the caller already holds for this work (search notes, inbox state, sent mail, conclusions). */
  workBundle?: readonly string[];
  /** redesign.json `extras` keys the caller knows apply (for skill preload). */
  skillExtras?: readonly string[];
  /** Outside text the work bundle carries (a company's message, someone else's mail): see PrepareHarperInputArgs. */
  externalSources?: HarperTurnRequest["externalSources"];
  proactiveContext: string;
  applicationEvent?: string;
  isSessionReengagement: boolean;
  reengagementOpportunities: string;
  scheduledOpportunities: string;
  pendingOpportunityFeedbackContext?: string | null;
  entry: {
    intentSummary?: string | null;
    opportunityContext?: CareerPostOnboardingContext | null;
    fromMail?: boolean;
    /** Cards they picked for Harper on the signup screen (first message after signup only). */
    handedOver?: string | null;
    /** Harper's 둘러보기 cards, one line each (first message after signup). */
    exploreCards?: string | null;
  };
  signupFinished: boolean;
  onboardingActive: boolean;
  userChatTurnCount: number;
  gmailConnected: boolean;
  careerCoachingActivity?: CareerCoachingActivity | null;
  opportunityStatus?: CareerPromptOpportunityStatus | null;
  companyTalentRequestText?: string | null;
  /** Opportunities and messages the recent conversation referred to, as reference lines. */
  conversationReferences?: string;
  locale: string | null;
  timeZone: string;
  requestTime: Date;
  version: CareerConversationVersion;
  /** The person's chat splits a reply into bubbles on [[bubble]] (theme B). */
  messageBubbles?: boolean;
  recommendationPace?: CareerRecommendationPace;
  promptExperiment?: CareerPromptExperiment;
  allowedToolNames?: readonly string[] | null;
  /** Tools this turn leaves out (the reply checklist where no visible chat reply is written). */
  excludeToolNames?: readonly string[];
  /** Outcomes the runtime already produced for this input (a coaching card choice it applied). */
  extraFacts?: readonly string[];
  workId?: string;
  assistantMessagePayload?: unknown;
};

export function harperChannelForTurn(
  facts: Pick<HarperChatTurnFacts, "requestChannel" | "adapter" | "backgroundInvocation" | "isConversationContinuation" | "workId">,
): HarperChannel {
  if (facts.requestChannel === "voice") return "voice";
  // A delegated task runs on its own; what it finishes with returns to the conversation that handed it over.
  if (facts.workId) return "background";
  if (facts.adapter?.channel === "email") return "email";
  if (facts.backgroundInvocation && !facts.isConversationContinuation) return "background";
  return "web_chat";
}

export function harperRunKindForChannel(channel: HarperChannel): HarperRunKind {
  return channel === "background" ? "background" : "chat";
}

type Payload = Record<string, any>;

function payloadOf(row: TalentMessageRow | null | undefined): Payload {
  const payload = row?.payload;
  return payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Payload : {};
}

/** The form open beside the chat when the message was sent (chat route `viewedForm`). */
function viewedFormOf(payload: Payload): ChatMessageEventInput["viewedForm"] {
  const form = payload.viewedForm && typeof payload.viewedForm === "object" ? payload.viewedForm as Payload : null;
  if (!form || !Number.isSafeInteger(form.formId) || !Number.isSafeInteger(form.revision)) return null;
  const typed = Array.isArray(form.typed) ? form.typed.flatMap((answer: Payload) =>
    answer && typeof answer.id === "string" ? [{ id: answer.id, label: typeof answer.label === "string" ? answer.label : answer.id, value: answer.value }] : []) : [];
  return { formId: form.formId, revision: form.revision, title: typeof form.title === "string" ? form.title : "", ...(typed.length ? { typed } : {}) };
}

function chatMessageInput(row: TalentMessageRow, timeZone: string, arrivedWhileWorking: boolean): ChatMessageEventInput {
  const payload = payloadOf(row);
  const action = payload.careerInputAction && typeof payload.careerInputAction === "object" ? payload.careerInputAction as Payload : {};
  const coaching = action.coachingActivityAction && typeof action.coachingActivityAction === "object" ? action.coachingActivityAction as Payload : null;
  const actionItem = payload.careerActionItem && typeof payload.careerActionItem === "object" ? payload.careerActionItem as Payload : null;
  const viewed = payload.viewedOpportunity && typeof payload.viewedOpportunity === "object" ? payload.viewedOpportunity as Payload : null;
  return {
    timeZone,
    messageId: row.id,
    uploads: Array.isArray(action.documentIds)
      ? action.documentIds.filter((id: unknown): id is string => typeof id === "string").map((documentId: string) => ({ documentId, fileName: documentId }))
      : undefined,
    viewedOpportunity: viewed && typeof viewed.roleId === "string"
      ? { roleId: viewed.roleId, label: typeof viewed.label === "string" ? viewed.label : viewed.roleId }
      : null,
    viewedForm: viewedFormOf(payload),
    // What the chat route stored with the message: the document open on screen, the message it replies to.
    viewedDocument: readViewedDocument(payload),
    aboutBrief: payload.aboutBrief === true,
    replyTo: readMessageReplyTo(payload),
    // Postings they named in the message (the /jobs draft, the composer's @-mention) are what the message is about.
    mentionedOpportunities: extractCareerOpportunityMentions(String(row.content ?? ""))
      .flatMap(mention => mention.roleId && !mention.targetKind ? [{ roleId: mention.roleId, label: mention.label || mention.roleId }] : []),
    // Companies recommended without a posting that they named (the company card's 지원하기 / 연락하기 button).
    mentionedCompanies: extractCareerOpportunityMentions(String(row.content ?? ""))
      .flatMap(mention => mention.roleId && mention.targetKind === "company" ? [{ companyWorkspaceId: mention.roleId, label: mention.label || mention.roleId }] : []),
    applyRequest: action.applyRequest === true,
    exploreCard: action.exploreCard ? exploreCardSnapshotSchema.safeParse(action.exploreCard).data ?? null : null,
    selectedMatchingId: typeof payload.selectedMatchingId === "string" ? payload.selectedMatchingId : null,
    actionItem: actionItem && typeof actionItem.id === "string"
      ? { id: actionItem.id, revision: Number(actionItem.revision ?? 0), title: typeof actionItem.title === "string" ? actionItem.title : null }
      : null,
    companyRequest: typeof action.companyRequestId === "string" ? { id: action.companyRequestId } : null,
    coachingCardAction: coaching && (coaching.action === "start" || coaching.action === "end")
      ? {
          action: coaching.action,
          activityMessageId: Number(coaching.activityMessageId),
          expectedRevision: Number(coaching.expectedRevision),
          channel: coaching.channel === "call" || coaching.channel === "chat" ? coaching.channel : null,
          current: true,
        }
      : null,
    arrivedWhileWorking,
  };
}

/** The event for an ordinary chat turn, read from the input rows the reply answers. */
function chatInputEvent(facts: HarperChatTurnFacts, rows: readonly TalentMessageRow[]): HarperEvent | null {
  const zone = facts.timeZone;
  const forms = rows.filter(row => row.message_type === "career_form_response")
    .flatMap(row => parseCareerFormResponses(row.payload));
  if (forms.length && forms.length === rows.filter(row => row.message_type === "career_form_response").length && rows.every(row => row.message_type === "career_form_response"))
    return buildFormAnswerEvent({ responses: forms, messageId: rows.at(-1)?.id, timeZone: zone });
  const last = rows.at(-1);
  if (!last) return null;
  // The "more open positions" button sends its own message type; the work is known from it (redesign README 6.1).
  if (rows.length === 1 && last.message_type === TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST)
    return buildButtonEvent({ button: { kind: "more_opportunities" }, sentMessage: last.content || null, timeZone: zone });
  const starterId = payloadOf(last).careerInputAction?.conversationStarterId;
  if (rows.length === 1 && typeof starterId === "string" && (CAREER_CONVERSATION_STARTER_IDS as readonly string[]).includes(starterId)) {
    return buildButtonEvent({
      button: { kind: "conversation_starter", starterId: starterId as CareerConversationStarterId, mode: "chat" },
      sentMessage: last.content || null,
      timeZone: zone,
    });
  }
  const events = rows.map((row, index) => buildChatMessageEvent(chatMessageInput(row, zone, index > 0)));
  if (events.length === 1) return events[0];
  // Several messages arrived for one reply: one event, every message's facts.
  const first = events[0];
  return {
    ...first,
    // An application or a way into a company asked for with a card's button is the work this reply does, whatever came first.
    scenario: events.find(event => event.scenario === "application_draft" || event.scenario === "join_company")?.scenario ?? first.scenario,
    summary: `The person sent ${events.length} messages before this reply; they are the latest messages in the conversation.`,
    facts: events.flatMap(event => event.facts),
    refs: [...new Set(events.flatMap(event => event.refs ?? []))],
    targets: events.flatMap(event => event.targets ?? []),
  };
}

function genericEvent(facts: HarperChatTurnFacts, channel: HarperChannel, summary: string, lines: string[], replyExpected: boolean): HarperEvent {
  return {
    kind: channel === "background" ? "daily_review" : "user_message",
    scenario: channel === "background" ? "daily" : channel === "email" ? "email_reply" : channel === "voice" ? "voice" : "chat",
    channel,
    summary,
    facts: lines.map(line => line.trim()).filter(Boolean),
    replyExpected,
  };
}

/**
 * An answer to an application's form (its start form or the postings it would submit) is application work, so the reply
 * gets the application skill from the start. Answering closes the form, so the open-form check in chatTurn.ts misses it.
 */
function answersApplicationForm(facts: HarperChatTurnFacts) {
  const rows = facts.inboxMessages?.length ? facts.inboxMessages : facts.sourceMessage ? [facts.sourceMessage] : [];
  return rows.some(row => row.role === "user" && row.message_type === "career_form_response"
    && parseCareerFormResponses(row.payload).some(response =>
      looksLikeApplicationStart(response.formSnapshot) || approvalSubmitsApplication(response.formSnapshot)));
}

/** What woke Harper for this turn. */
function eventForTurn(facts: HarperChatTurnFacts, channel: HarperChannel): HarperEvent {
  const zone = facts.timeZone;
  if (facts.event) return facts.event;
  if (facts.backgroundRun && !facts.workId) {
    const extra: BackgroundRunEventExtra = {
      ...(facts.backgroundExtra ?? {}),
      timeZone: zone,
      neverWrote: facts.userChatTurnCount === 0,
      signupFinished: facts.signupFinished,
      // Someone who left the signup form: the /jobs posting on their first signup record (fetchUnfinishedSignupEntry)
      // or the Harper email they came through, as their first contact would have it.
      ...(facts.signupFinished === false ? {
        entry: {
          opportunity: facts.entry.opportunityContext?.entryOpportunity,
          intentSummary: facts.entry.intentSummary,
          fromMail: facts.entry.fromMail,
        },
      } : {}),
      // The first message after signup, and the message with its search's results (background/runStart.ts).
      firstContact: facts.backgroundRun.trigger === "conversation_completed" || facts.backgroundRun.trigger === CAREER_FIRST_RECOMMENDATIONS_TRIGGER ? {
        hasWrittenBefore: facts.userChatTurnCount > 0,
        entry: {
          opportunity: facts.entry.opportunityContext?.entryOpportunity,
          intentSummary: facts.entry.intentSummary,
          fromMail: facts.entry.fromMail,
        },
        handedOver: facts.entry.handedOver,
        exploreCards: facts.entry.exploreCards,
      } : null,
    };
    return buildBackgroundRunEvent(facts.backgroundRun, extra);
  }
  const rows = facts.inboxMessages?.length ? [...facts.inboxMessages] : facts.sourceMessage ? [facts.sourceMessage] : [];
  const userRows = rows.filter(row => row.role === "user");
  if (userRows.length && channel === "web_chat") {
    const event = chatInputEvent(facts, userRows);
    if (event) return event;
  }
  if (!userRows.length && channel !== "voice" && !facts.backgroundInvocation && !facts.isSessionReengagement && facts.userChatTurnCount === 0) {
    return buildFirstContactEvent({
      channel: channel === "email" ? "email" : "web_chat",
      signupFinished: facts.signupFinished,
      entry: {
        opportunity: facts.entry.opportunityContext?.entryOpportunity,
        intentSummary: facts.entry.intentSummary,
        fromMail: facts.entry.fromMail,
      },
      timeZone: zone,
    });
  }
  if (facts.isSessionReengagement) {
    return {
      kind: "return",
      scenario: facts.onboardingActive ? "return_onboarding" : "return",
      channel: "web_chat",
      summary: "The person opened Career again without writing anything.",
      facts: [facts.proactiveContext],
      replyExpected: false,
    };
  }
  if (channel === "email") {
    return genericEvent(facts, channel, "The person wrote by email; their message is the latest one.", [], true);
  }
  if (channel === "background") {
    return genericEvent(facts, channel, "A background run started for this person.", [facts.proactiveContext], false);
  }
  return genericEvent(facts, channel, userRows.length
    ? "The person wrote; their message is the latest one in the conversation."
    : "Harper is continuing work in this conversation.", [facts.proactiveContext], userRows.length > 0);
}

/** Facts that hold for this turn whatever woke Harper. */
function turnFacts(facts: HarperChatTurnFacts, event: HarperEvent): string[] {
  const zone = facts.timeZone;
  const coaching = facts.careerCoachingActivity;
  const status = facts.opportunityStatus;
  return [
    facts.applicationEvent ? facts.applicationEvent : "",
    // A background run's event already says what it carries; chat turns read pending feedback here.
    event.channel !== "background" ? facts.pendingOpportunityFeedbackContext ?? "" : "",
    facts.companyTalentRequestText ?? "",
    coaching?.status === "active" ? `Coaching activity in progress:\n${formatCareerCoachingSnapshot(coaching)}` : "",
    status?.isInitialSearchRunning
      ? `The first opportunity search after signup is still running${status.activeRunCreatedAt ? ` (started ${formatEventTime(status.activeRunCreatedAt, zone)})` : ""}.`
      : "",
    !facts.signupFinished && event.kind !== "first_contact" && !facts.onboardingActive ? "They have not finished the signup form." : "",
    facts.onboardingActive ? "They are still in onboarding; Career opens on this conversation until it is finished." : "",
    ...(facts.extraFacts ?? []),
  ].map(line => line.trim()).filter(Boolean);
}

export async function buildHarperChatTurnRequest(facts: HarperChatTurnFacts): Promise<HarperTurnRequest> {
  const channel = harperChannelForTurn(facts);
  const runKind = harperRunKindForChannel(channel);
  const base = eventForTurn(facts, channel);
  const extraFacts = turnFacts(facts, base);
  const references = facts.conversationReferences?.trim();
  const event: HarperEvent = {
    ...base,
    facts: [...base.facts, ...extraFacts.filter(line => !base.facts.includes(line))],
    ...(references ? { refs: [...new Set([...(base.refs ?? []), references])] } : {}),
  };
  const skillExtras = [
    ...(facts.skillExtras ?? []),
    ...(answersApplicationForm(facts) ? ["application"] : []),
    ...(facts.backgroundRun && !facts.workId ? dailySourceScenarios(facts.backgroundRun) : []),
    ...(facts.careerCoachingActivity?.status === "active" ? ["coaching"] : []),
  ];
  return {
    channel,
    runKind,
    event,
    locale: facts.locale,
    timeZone: facts.timeZone,
    requestTime: facts.requestTime,
    version: facts.version,
    ...(facts.messageBubbles ? { messageBubbles: true } : {}),
    recommendationPace: facts.recommendationPace,
    onboardingActive: facts.onboardingActive,
    userChatTurnCount: facts.userChatTurnCount,
    signupFinished: facts.signupFinished,
    delegated: Boolean(facts.workId),
    promptExperiment: facts.promptExperiment,
    allowedToolNames: facts.allowedToolNames,
    excludeToolNames: facts.excludeToolNames,
    emailMode: facts.adapter?.emailMode,
    workBundle: [
      ...(facts.workBundle ?? []),
      // Candidates a return or a run starts from; the periodic run's own input arrives in workBundle.
      facts.isSessionReengagement ? facts.reengagementOpportunities : "",
      facts.scheduledOpportunities,
    ].filter(Boolean),
    skillExtras: [...new Set(skillExtras)],
    devSkills: channel === "web_chat" ? careerDevSkillsForMessages(
      facts.inboxMessages?.length ? facts.inboxMessages : facts.sourceMessage ? [facts.sourceMessage] : [],
    ) : [],
    ...(facts.externalSources?.length ? { externalSources: facts.externalSources } : {}),
  };
}

export type { HarperEvent, HarperTurnRequest };
