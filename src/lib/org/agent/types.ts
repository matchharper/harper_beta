import type { OrgAgentModelId } from "@/lib/org/agent/modelConfig";
import type { BillingActionNotice } from "@/lib/org/billing/types";
import type {
  MeetingScheduleAdditionalMessage,
  MeetingScheduleDraftBlocker,
  MeetingScheduleDraftConfig,
} from "@/lib/meetings/scheduleDraft";
import type { ChatAttachmentPayload } from "@/types/chat";

export type OrgAgentMode = "general" | "role" | "role_creation";

export type OrgAgentMessageAttachment = Pick<
  ChatAttachmentPayload,
  "kind" | "mime" | "name" | "size" | "truncated" | "url"
>;

export type OrgRoleCreationChoice = {
  actionId: string;
  kind: "role_creation_confirmation";
  label: string;
  status: "declined" | "pending" | "confirmed";
  value: "no" | "yes";
};

export type OrgAgentCandidateDecision = "accept" | "decline";

export type OrgAgentCompanyIntroDecision = "request_intro" | "pass";

export type OrgAgentCompanyIntroDecisionConfirmation = {
  actorId: string;
  companyAppeal: string | null;
  /** pass only: the company's own reason, kept on the company decision record. */
  reason?: string | null;
  /** pass only: reason tags for the same record. */
  reasonTags?: string[];
  decision: OrgAgentCompanyIntroDecision;
  introCandidateId: string;
  introRecipientEmails: string[];
  nextStageId: string | null;
  roleId: string;
  slackThreadId: string | null;
  talentId: string;
};

export type OrgAgentCandidateConnectionMethod =
  | "intro_email"
  | "direct_contact"
  | "schedule_interview";

export type OrgAgentMeetingScheduleConfirmation = {
  additionalMessage: MeetingScheduleAdditionalMessage | null;
  availabilityVersion: number | null;
  config: MeetingScheduleDraftConfig;
  draftBlocker: MeetingScheduleDraftBlocker;
  meetingStage:
    | import("@/lib/meetings/scheduleDraft").MeetingScheduleStageProfile
    | null;
};

export type OrgAgentCandidateDecisionConfirmation = {
  notifyCandidateOnClosure?: boolean;
  actorId: string;
  connectionMethod: OrgAgentCandidateConnectionMethod | null;
  decision: OrgAgentCandidateDecision;
  introEmails: string[];
  meetingDraft: OrgAgentMeetingScheduleConfirmation | null;
  processStageId: string | null;
  reason: string | null;
  /** decline only: reason tags for the company decision record. */
  reasonTags?: string[];
  recommendationId: string;
  roleId: string;
  slackThreadId: string | null;
  talentId: string;
};

export type OrgAgentMessageRole = "assistant" | "system" | "user";
export type OrgAgentMessageStatus = "completed" | "failed" | "pending";

export type OrgAgentReadAudience = "caller" | "company_safe";

export const ORG_AGENT_MORE_DATA_KINDS = [
  "members",
  "company_details",
  "workspace_memory",
] as const;

export type OrgAgentMoreDataKind = (typeof ORG_AGENT_MORE_DATA_KINDS)[number];

export type OrgAgentRetainedDataActivation = {
  activatedAt?: string | null;
  activatedByUserMessageId: number;
  fullTextKeys: string[];
  kind: OrgAgentMoreDataKind;
  scopeKey: string;
};

export type OrgAgentMention = {
  displayName: string;
  recommendationId?: string | null;
  roleId?: string | null;
  talentId: string;
};

export type OrgAgentThinkingLogIcon =
  | "read"
  | "write"
  | "send"
  | "run"
  | "search"
  | "link";

export type OrgAgentThinkingLog = {
  at: string;
  id?: string;
  icon?: OrgAgentThinkingLogIcon;
  label: string;
  status?: "done" | "error" | "running";
  /** What a web step looks at (search words or a page's host), shown while it runs. */
  target?: string;
};

export type OrgAgentMessageAction =
  | {
      id: string;
      kind: "schedule_meeting";
      label: string;
      payload: {
        reason?: string | null;
        topic: string;
      };
      status?: "idle" | "sent";
    }
  | {
      id: string;
      kind: "entity_updated";
      label: string;
      payload: {
        changeSummary: string;
        scope: "company" | "role";
      };
      status?: "idle";
    }
  | {
      /** Legacy action kind used by request-only Agent messages. */
      id: string;
      kind: "request_updated";
      label: string;
      payload: {
        changeSummary: string;
        scope: "company" | "role";
      };
      status?: "idle";
    };

export type OrgAgentMessageMetadata = {
  emailReplyJobId?: string;
  emailAliasId?: string;
  /** Daily hiring overview receipt identity, scoped to its Slack channel. */
  roleSummaryDeliveryKey?: string;
  companyMessageBatch?: { batchId: string; ref: string; sourceMessageId: number; channelDbId: string; replyToMessageId?: number | null; threadRef?: string | null };
  companyMessageReceipt?: { channelId: string; slackMessageTs: string; threadId: string };
  /** Rendered by web/Slack only; excluded from conversation and summary inputs. */
  billingNotice?: BillingActionNotice;
  /** Stable browser submission identity for company onboarding recovery. */
  onboardingSubmissionId?: string;
  /**
   * Server-authored delivery identity for one company-side LLM turn. This is
   * deliberately structural: the model decides whether a progress or terminal
   * message is useful, while the server uses this identity only for ordering
   * and idempotent recovery.
   */
  agentTurn?: {
    phase: "progress" | "terminal";
    runId: string;
    sequence: number;
    trigger: "direct_message" | "web_action" | "candidate_contact";
  };
  actions?: OrgAgentMessageAction[];
  attachments?: OrgAgentMessageAttachment[];
  autoIntroToCompany?: {
    candidateIds: string[];
    candidateKeys: string[];
    pendingSinceByCandidateKey: Record<string, string>;
    reasonSourceByCandidateKey: Record<string, "codex" | "codex-authored">;
    roleIds: string[];
    webToolCallCount?: number;
  };
  candidateConnectionConfirmations?: OrgAgentCandidateDecisionConfirmation[];
  companyIntroDecisionConfirmations?: OrgAgentCompanyIntroDecisionConfirmation[];
  candidateRelayRef?: {
    relayId: string;
    recommendationId: string;
    requestId?: string | null;
    roleId: string;
    talentId: string;
  };
  companyMatchingSearchResult?: {
    idempotencyKey: string;
    runId: string;
    /** Message boundaries retained for exact Slack rendering and delivery retry. */
    parts?: Array<{ candidateId: string | null; text: string }>;
  };
  /** Durable receipt identity for candidate-card posts, without a new table. */
  slackCandidateDelivery?: {
    deliveryKey: string;
    postKey: string;
    channelId: string;
  };
  contactDraftRef?: {
    contactId: string;
    revision: number;
  };
  contactDraftRefs?: Array<{
    contactId: string;
    revision: number;
  }>;
  fallbackReason?: string | null;
  historyTruncated?: boolean;
  llmUsage?: {
    cacheCreationInputTokens: number;
    cacheReadInputTokens: number;
    completionCount: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  model?: string | null;
  /** Server-authored role context used to resolve Slack candidate links. */
  preferredRoleId?: string | null;
  requestChange?: {
    after: string | null;
    before: string | null;
    changeSummary: string;
    scope: "company" | "role";
  };
  requestChanges?: Array<{
    after: string | null;
    before: string | null;
    changeSummary: string;
    scope: "company" | "role";
  }>;
  retainedDataActivations?: OrgAgentRetainedDataActivation[];
  slackChoiceSourceJobId?: string;
  /** Server-only marker for exact Slack messages transferred into a new role thread. */
  slackRoleCreationBootstrap?: {
    contextMessageCount: number;
    isCurrent: boolean;
    sourceKey: string;
    sourceMessageId: number;
    sourceSlackThreadId: string;
  };
  slackReplyJobId?: string;
  webActionJobId?: string;
  source?: string | null;
  /** Server-authored origin of a saved public role-writing response. */
  roleCreationView?: "role_setup" | "role_details";
  roleCreation?: {
    choices?: OrgRoleCreationChoice[];
    confirmationPrompt?: string;
    roleId: string;
  };
  /** A role start question card in the role chat; answered through the shared question state. */
  roleStartQuestion?: {
    questionId: string;
    chips: Array<{ id: string; label: string }>;
    status: "pending" | "answered" | "skipped" | "closed";
    answeredChipId?: string | null;
  };
  /** Link card shown when the role start questions are finished. */
  roleStartBriefReady?: { href: string };
  /** Registration finished from the start flow: how many went to the inbox. */
  roleStartRegistered?: { kept: number; picked: number };
  roleCreationConfirmation?: {
    actionId: string;
    decision: "no" | "yes";
    kind: "assistant" | "user";
    sourceMessageId: number;
  };
  /** Server-only extracted context retained for later turns; UI uses attachments. */
  roleCreationAttachments?: ChatAttachmentPayload[];
  /** Server-only Slack file text retained for later turns; UI uses attachments. */
  slackFileAttachments?: ChatAttachmentPayload[];
  slackFileErrors?: string[];
  slackUserName?: string | null;
  toolResults?: Array<{
    callId: string;
    /** Bounded, user-safe facts required to continue an incomplete tool flow. */
    continuationContext?: string;
    /** Server-only execution error text for investigation; never shown or sent to the model. */
    diagnostic?: string;
    name: string;
    status: "error" | "success" | "unchanged";
    summary: string;
  }>;
  updateProposalRef?: {
    proposalId: string;
    summary: string;
  };
};

export type OrgAgentMessage = {
  authorUserId: string | null;
  content: string;
  createdAt: string;
  id: number;
  mentions: OrgAgentMention[];
  metadata: OrgAgentMessageMetadata;
  model: string | null;
  role: OrgAgentMessageRole;
  sourceSurface: "slack" | "web";
  status: OrgAgentMessageStatus;
  thinkingLogs: OrgAgentThinkingLog[];
};

export type OrgAgentConversation = {
  conversationId: string;
  /** Null for workspace chat; otherwise the owning role for role-scoped chat. */
  roleId: string | null;
  title: string | null;
  workspaceId: string;
};

export type OrgAgentMessagesResponse = {
  conversation: OrgAgentConversation;
  hasMore: boolean;
  latestUserMessageAt: string | null;
  messages: OrgAgentMessage[];
  nextCursor: number | null;
  ok: true;
};

export type OrgAgentMentionCandidate = {
  headline: string | null;
  label: string;
  profilePicture: string | null;
  recommendedAt: string;
  recommendationId: string;
  roleId: string;
  roleName: string;
  stage: string;
  stageLabel: string;
  subtitle: string;
  talentId: string;
};

export type OrgAgentMentionsResponse = {
  candidates: OrgAgentMentionCandidate[];
  hasMore: boolean;
  nextOffset: number | null;
  ok: true;
  totalCount: number;
};

export type OrgAgentChatBody = {
  attachments?: ChatAttachmentPayload[];
  draftRoleId?: string;
  mentions?: OrgAgentMention[];
  message?: string;
  mode?: OrgAgentMode;
  roleCreationView?: "role_details";
  model?: OrgAgentModelId | string | null;
  responseLocale?: "ko" | "en";
  /** Required for role and role_creation conversations. */
  roleId?: string;
  workspaceId?: string;
};

export type OrgRoleCreationConfirmationBody = {
  actionId?: string;
  decision?: "no" | "yes";
  messageId?: number;
  roleId?: string;
  responseLocale?: "ko" | "en";
  workspaceId?: string;
};

export type OrgAgentMeetingRequestBody = {
  actionId?: string;
  messageId?: number;
  reason?: string | null;
  roleId?: string;
  topic?: string;
  workspaceId?: string;
};

export type OrgAgentMeetingRequestResponse = {
  ok: true;
};
