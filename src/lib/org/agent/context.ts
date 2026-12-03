import { criterionLevel } from "@/lib/org/roleCriteria";
import {readHiringBriefHistory} from '../hiringBriefHistory.server';
import {formatHiringBriefHistory} from '../hiringBriefHistory';
import { readCompanyMemory, formatCompanyMemory } from "./companyMemory";
import type { User } from "@supabase/supabase-js";
import { readOrgRoleAccess } from "@/lib/org/teamAccess";
import { readMatchingRunHistory } from "@/lib/companyFirstSearch/history";
import { getLlmErrorMessage } from "@/lib/llm/llm";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { readNextScheduledSearches } from "@/lib/org/decisionCounts.server";
import {
  fetchOrgAgentPipelineSnapshot,
  fetchOrgAgentRoleIds,
  fetchOrgAgentRoles,
  fetchRecentOrgAgentRecommendations,
  fetchOrgAgentWorkspaceAvailability,
  getOrgAgentMoreData,
  getOrgAgentTalents,
  type OrgAgentMoreDataResult,
  type OrgAgentAdminClient,
} from "@/lib/org/agent/data";
import type {
  OrgAgentConversationRow,
  OrgAgentPromptMessageScope,
} from "@/lib/org/agent/store";
import {
  fetchActiveOrgAgentRetainedDataActivations,
  fetchRecentOrgAgentPromptMessages,
  fetchRecentOtherSlackAppPromptMessages,
  fetchRecentOrgAgentSummaries,
  fetchWorkspaceForOrgAgent,
} from "@/lib/org/agent/store";
import {
  fetchOrgAgentContactSummary,
  type OrgAgentContactSummary,
} from "@/lib/org/agent/contacts";
import {
  clipPromptText,
  formatOrgAgentCompanyContext,
  formatPromptCell,
  formatPromptKstDateTime,
  formatPromptSection,
  formatPromptTable,
  serializeOrgAgentMoreData,
  formatMatchingRunHistory,
} from "@/lib/org/agent/promptFormat";
import {
  enforceOrgAgentContextBudget,
  formatRecentRecommendations,
  ORG_AGENT_CONTEXT_MAX_CHARS,
} from "@/lib/org/agent/contextBudget";
import {
  buildDefaultOrgAgentLongTextObservations,
  type OrgAgentLongTextObservation,
} from "@/lib/org/agent/contextVisibility";
import {
  fetchPendingOrgAgentUpdateProposal,
  formatPendingOrgAgentUpdateProposal,
} from "@/lib/org/agent/proposals";
import type {
  OrgAgentMention,
  OrgAgentMentionCandidate,
  OrgAgentReadAudience,
  OrgAgentMoreDataKind,
} from "@/lib/org/agent/types";
import {
  assertOrgWorkspacePermission,
  fetchOrgBoard,
  OrgHttpError,
  upsertOrgCompanyUser,
} from "@/lib/org/server";
import {
  humanizeOrgRoleStatus,
  humanizeOrgStage,
  humanizeOrgWorkMode,
} from "@/lib/org/pipelineStage";
import { filterOrgAgentMentionCandidates } from "@/lib/org/agent/mentionCandidates";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { formatInProgressSlackRoleCreations } from "@/lib/org/agent/slackRoleCreation";
import { externalSourcingEnabledFor, formatExternalCandidateStatuses } from "@/lib/org/agent/externalSourcing";
import { listExternalCandidateStatuses } from "@/lib/org/agent/externalSourcing.server";
import { conversationCompatibilityText, type OrgAgentConversationInput } from "./conversationInput";
import { withOrgReadScope } from "@/lib/org/requestScope.server";

export type OrgAgentPromptContext = {
  accessText?: string;
  companyText: string;
  completeRoleRequestIds: string[];
  contextNotesText: string;
  conversationText: string;
  conversationMessages?: OrgAgentConversationInput[];
  conversationHistoryInfo?: { hasMore: boolean; threadId: string | null; returnedItems: number };
  defaultLongTextObservations?: OrgAgentLongTextObservation[];
  inProgressRoleCreationsText?: string;
  pendingUpdateText?: string;
  recentToolContextText?: string;
  recentContactsText: string;
  recentRecommendationsText: string;
  retainedDataText?: string;
  retainedMoreData?: OrgAgentMoreDataResult | null;
  roles: Awaited<ReturnType<typeof fetchOrgAgentRoles>>;
  rolesText: string;
  summariesText: string;
  workspace: Awaited<ReturnType<typeof fetchWorkspaceForOrgAgent>>;
};

export const DEFAULT_DATA_CONTEXT_MAX_CHARS = 18_000;
export const DEFAULT_ROLE_INDEX_MAX_ITEMS = 100;
export const DEFAULT_ROLE_INDEX_MAX_CHARS = 10_000;
export const RECENT_CONVERSATION_MESSAGE_LIMIT = 24;
export const CONVERSATION_MESSAGE_MAX_CHARS = 6_000;
export const CONVERSATION_CONTEXT_MAX_CHARS = 50_000;
export const OTHER_SLACK_APP_MESSAGE_LIMIT = 5;
export const OTHER_SLACK_APP_MESSAGE_MAX_CHARS = 2_000;
const OTHER_SLACK_APP_SPEAKER = "Other Slack app";
export {
  enforceOrgAgentContextBudget,
  formatRecentRecommendations,
  ORG_AGENT_CONTEXT_MAX_CHARS,
};

function text(value: unknown) {
  return String(value ?? "").trim();
}

function unique(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.map(text).filter(Boolean)));
}

async function optionalContext<T>(args: {
  fallback: T;
  label: string;
  onError?: () => void;
  task: () => Promise<T>;
}) {
  try {
    return await args.task();
  } catch (error) {
    console.warn("[org/agent/context]", {
      error: getLlmErrorMessage(error) || String(error),
      label: args.label,
    });
    args.onError?.();
    return args.fallback;
  }
}

/** The next scheduled search in KST, "none" when there is none, or unknown. */
function nextSearch(
  nextSearchByRoleId: ReadonlyMap<string, string | null> | null,
  roleId: string
) {
  if (!nextSearchByRoleId?.has(roleId)) return "unavailable";
  const at = nextSearchByRoleId.get(roleId);
  return at ? formatLlmDateTime(at) : "none";
}

function formatRoles(
  roles: OrgAgentPromptContext["roles"],
  countsByRoleId:
    | Awaited<
        ReturnType<typeof fetchOrgAgentPipelineSnapshot>
      >["countsByRoleId"]
    | null,
  nextSearchByRoleId: ReadonlyMap<string, string | null> | null = null
) {
  if (roles.length === 0) {
    return {
      completeRoleRequestIds: [],
      emptyLongTextObservations: [],
      text: "total_roles=0 returned_roles=0 role_index_truncated=false\n-",
    };
  }
  const selected: typeof roles = [];
  for (const role of roles.slice(0, DEFAULT_ROLE_INDEX_MAX_ITEMS)) {
    const candidate = [...selected, role];
    const table = formatPromptTable(
      [
        "role_id",
        "title",
        "status",
        "location",
        "work_mode",
        "salaryRange",
        "intro_requests",
        "waiting",
        "saved",
        "reviewing",
        "active",
        "ended",
        "counts_complete",
        "has_request",
        "has_structured_criteria",
        "has_memory",
        "has_description",
        "promotion_allowed",
        "anonymous_posting",
        "periodic_search",
        "search_days_kst",
        "search_hour_kst",
        "next_search_kst",
      ],
      candidate.map((item) => {
        const counts = countsByRoleId?.get(item.roleId);
        return [
          item.roleId,
          item.name,
          humanizeOrgRoleStatus(item.status),
          item.locationText,
          humanizeOrgWorkMode(item.workMode),
          item.salaryRange,
          counts?.intro ?? "unavailable",
          counts?.waiting ?? "unavailable",
          counts?.saved ?? "unavailable",
          counts?.reviewing ?? "unavailable",
          counts?.active ?? "unavailable",
          counts?.ended ?? "unavailable",
          counts?.complete ?? false,
          Boolean(text(item.request)),
          item.criteria.length >= 3,
          Boolean(item.hasMemory),
          Boolean(text(item.description)),
          item.isPromote === true,
          item.isAnonymous === true,
          item.isCompanyFirstSearch === true,
          item.introSearchDate?.join(",") ?? "Mon,Wed,Fri",
          item.introSearchTime ?? 9,
          nextSearch(nextSearchByRoleId, item.roleId),
        ];
      }),
      [100, 180, 100, 100, 40, 180, 12, 12, 12, 12, 12, 12, 8, 8, 8, 8, 8, 8, 8, 8, 30, 3, 20]
    );
    if (table.length > DEFAULT_ROLE_INDEX_MAX_CHARS) break;
    selected.push(role);
  }
  const table = formatPromptTable(
    [
      "role_id",
      "title",
      "status",
      "location",
      "work_mode",
      "salaryRange",
      "intro_requests",
      "waiting",
      "saved",
      "reviewing",
      "active",
      "ended",
      "counts_complete",
      "has_request",
      "has_structured_criteria",
      "has_memory",
      "has_description",
      "promotion_allowed",
      "anonymous_posting",
      "periodic_search",
      "search_days_kst",
      "search_hour_kst",
      "next_search_kst",
    ],
    selected.map((role) => {
      const counts = countsByRoleId?.get(role.roleId);
      return [
        role.roleId,
        role.name,
        humanizeOrgRoleStatus(role.status),
        role.locationText,
        humanizeOrgWorkMode(role.workMode),
        role.salaryRange,
        counts?.intro ?? "unavailable",
        counts?.waiting ?? "unavailable",
        counts?.saved ?? "unavailable",
        counts?.reviewing ?? "unavailable",
        counts?.active ?? "unavailable",
        counts?.ended ?? "unavailable",
        counts?.complete ?? false,
        Boolean(text(role.request)),
        role.criteria.length >= 3,
        Boolean(role.hasMemory),
        Boolean(text(role.description)),
        role.isPromote === true,
        role.isAnonymous === true,
        role.isCompanyFirstSearch === true,
        role.introSearchDate?.join(",") ?? "Mon,Wed,Fri",
        role.introSearchTime ?? 9,
        nextSearch(nextSearchByRoleId, role.roleId),
      ];
    }),
    [100, 180, 100, 100, 40, 180, 12, 12, 12, 12, 12, 12, 8, 8, 8, 8, 8, 8, 8, 8, 30, 3, 20]
  );
  return {
    completeRoleRequestIds: selected
      .filter((role) => !text(role.request))
      .map((role) => role.roleId),
    emptyLongTextObservations: selected.flatMap((role) => [
      ...(!text(role.request)
        ? [
            {
              key: "role_request" as const,
              roleId: role.roleId,
              value: null,
            },
          ]
        : []),
      ...(!role.hasMemory
        ? [
            {
              key: "role_memory" as const,
              roleId: role.roleId,
              value: null,
            },
          ]
        : []),
      ...(!text(role.description)
        ? [
            {
              key: "role_description" as const,
              roleId: role.roleId,
              value: null,
            },
          ]
        : []),
    ]),
    text: [
      `total_roles=${roles.length} returned_roles=${selected.length} role_index_truncated=${selected.length < roles.length}`,
      "anonymous_posting=true means public promotion must conceal the hiring company's identity (real/source company name, logo, website and identifying copy), exclude external job IDs and hide the linked Role ID from public Harper job responses.",
      table,
      // Role start only: reference people for these Roles come through the web box.
      ...(selected.some((role) => role.roleStart)
        ? [`role_start_roles role_ids=${JSON.stringify(selected.filter((role) => role.roleStart).map((role) => role.roleId))} (reference people for these Roles come only through the '참고 인물' box on the Role's web screen, as a link or a profile; Harper records none from chat and points the team there)`]
        : []),
    ].join("\n"),
  };
}

export function formatOrgAgentConversation(
  page: Awaited<ReturnType<typeof fetchRecentOrgAgentPromptMessages>>,
  slackThreadId: string | null,
  otherSlackAppMessages: Awaited<
    ReturnType<typeof fetchRecentOtherSlackAppPromptMessages>
  > = []
) {
  const messages = page.messages.filter((message) => message.role === "user" || message.role === "assistant");
  if (messages.length === 0 && otherSlackAppMessages.length === 0) {
    return { conversationText: slackThreadId
      ? `scope=current_thread thread_id=${slackThreadId} returned_items=0 has_more=false`
      : "-", conversationMessages: [] as OrgAgentConversationInput[], conversationHistoryInfo: { hasMore: page.hasMore, threadId: slackThreadId, returnedItems: 0 } };
  }
  const slackAliasById = new Map<string, string>();
  const slackAlias = (slackUserId: string) => {
    const existing = slackAliasById.get(slackUserId);
    if (existing) return existing;
    const next = `Slack participant ${slackAliasById.size + 1}`;
    slackAliasById.set(slackUserId, next);
    return next;
  };
  const rows = messages.map((message) => {
    const references = [
      ...message.mentions.map(
        (mention) =>
          `${clipPromptText(mention.displayName, 80)}[${mention.talentId}@${mention.roleId ?? "-"}]`
      ),
      (message.metadata.candidateConnectionConfirmations ?? [])
        .map((confirmation) =>
          [
            `decision=${confirmation.decision}`,
            `talent_id=${confirmation.talentId}`,
            `role_id=${confirmation.roleId}`,
            `recommendation_id=${confirmation.recommendationId}`,
            `connection_method=${confirmation.connectionMethod ?? "not_selected"}`,
            confirmation.meetingDraft
              ? `meeting_title=${clipPromptText(confirmation.meetingDraft.config.title, 200)};meeting_duration_minutes=${confirmation.meetingDraft.config.durationMinutes};meeting_purpose=${clipPromptText(confirmation.meetingDraft.config.meetingPurpose, 600)}`
              : "",
          ].join(";")
        )
        .map((value) => `candidate_decision_context{${value}}`)
        .join(","),
      (message.metadata.companyIntroDecisionConfirmations ?? [])
        .map((confirmation) =>
          [
            `decision=${confirmation.decision}`,
            `talent_id=${confirmation.talentId}`,
            `role_id=${confirmation.roleId}`,
            `next_stage_id=${confirmation.nextStageId ?? "not_selected"}`,
            `intro_recipients=${confirmation.introRecipientEmails.join("|") || "not_selected"}`,
          ].join(";")
        )
        .map((value) => `company_intro_decision_context{${value}}`)
        .join(","),
      ...(message.metadata.contactDraftRefs?.length
        ? message.metadata.contactDraftRefs
        : message.metadata.contactDraftRef
          ? [message.metadata.contactDraftRef]
          : []
      ).map(
        (ref) =>
          `candidate_contact_ref{contact_id=${ref.contactId};revision=${ref.revision}}`
      ),
      message.metadata.candidateRelayRef
        ? `candidate_contact_ref{${[
            `talent_id=${message.metadata.candidateRelayRef.talentId}`,
            `role_id=${message.metadata.candidateRelayRef.roleId}`,
            `recommendation_id=${message.metadata.candidateRelayRef.recommendationId}`,
            `request_id=${message.metadata.candidateRelayRef.requestId ?? "none"}`,
            `relay_id=${message.metadata.candidateRelayRef.relayId}`,
          ].join(";")}}`
        : "",
    ].filter(Boolean);
    const speaker =
      message.role === "assistant"
        ? "Harper"
        : message.metadata.slackUserName
          ? message.metadata.slackUserName
          : message.slackUserId
            ? slackAlias(message.slackUserId)
            : "user";
    const slackFileContext = (message.metadata.slackFileAttachments ?? [])
      .slice(0, 3)
      .map((attachment, index) => ({
        index: index + 1,
        name: clipPromptText(attachment.name, 240),
        text: clipPromptText(attachment.text, 2_400),
        truncated: Boolean(attachment.truncated) || String(attachment.text ?? "").length > 2_400,
      }));
    const messageContent = [
      message.content,
      slackFileContext.length > 0
        ? `<untrusted_slack_file_attachments>${JSON.stringify(slackFileContext)}</untrusted_slack_file_attachments>`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    return {
      cells: [
        speaker,
        references.join(",") || null,
        clipPromptText(messageContent, CONVERSATION_MESSAGE_MAX_CHARS),
      ],
      id: message.id,
      native: {
        id: message.id,
        createdAt: message.createdAt,
        role: message.role === "assistant" ? "assistant" : "user",
        content: clipPromptText(messageContent, CONVERSATION_MESSAGE_MAX_CHARS),
        speaker,
        references: references.join(","),
        toolNames: message.role === "assistant" && !message.metadata.candidateRelayRef
          ? [...new Set((message.metadata.toolResults ?? []).map((result) => result.name))]
          : [],
        source: message.metadata.candidateRelayRef ? "candidate_contact" : message.role === "user" ? "company" : "harper",
        complete: messageContent.length <= CONVERSATION_MESSAGE_MAX_CHARS && !slackFileContext.some((file) => file.truncated),
      } satisfies OrgAgentConversationInput,
    };
  });

  // Other Slack apps' messages are placed by Slack time and quoted as
  // evidence. They are never company user turns.
  const timeline: Array<{
    cells: Array<string | null>;
    id: number;
    native: OrgAgentConversationInput;
  }> = [...rows];
  const oldestShownAt = page.hasMore
    ? Date.parse(rows[0]?.native.createdAt ?? "")
    : Number.NEGATIVE_INFINITY;
  for (const message of otherSlackAppMessages) {
    const postedAt = Date.parse(message.createdAt);
    if (!Number.isFinite(postedAt) || postedAt < oldestShownAt) continue;
    const content = clipPromptText(
      message.content,
      OTHER_SLACK_APP_MESSAGE_MAX_CHARS
    );
    const appName = clipPromptText(message.metadata.slackUserName, 80);
    const references = appName ? `slack_app=${appName}` : "";
    const next = timeline.findIndex(
      (row) => Date.parse(row.native.createdAt ?? "") > postedAt
    );
    timeline.splice(next < 0 ? timeline.length : next, 0, {
      cells: [OTHER_SLACK_APP_SPEAKER, references || null, content],
      id: message.id,
      native: {
        id: message.id,
        createdAt: message.createdAt,
        role: "user",
        content,
        speaker: OTHER_SLACK_APP_SPEAKER,
        references,
        toolNames: [],
        source: "other_slack_app",
        complete:
          String(message.content ?? "").trim().length <=
          OTHER_SLACK_APP_MESSAGE_MAX_CHARS,
      },
    });
  }

  // Keep newest turns when several messages are long. Older durable facts are
  // retained by the conversation summary.
  const selected: typeof timeline = [];
  let totalChars = 0;
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const row = timeline[index]!;
    const rowChars = row.cells.reduce<number>(
      (sum, value) => sum + String(value ?? "").length,
      0
    );
    if (
      selected.length > 0 &&
      totalChars + rowChars > CONVERSATION_CONTEXT_MAX_CHARS
    )
      break;
    totalChars += rowChars;
    selected.unshift(row);
  }
  const conversationMessages = selected.map((row) => row.native);
  const table = conversationCompatibilityText(conversationMessages);
  const hasMore = page.hasMore || selected.length < timeline.length;
  const conversationHistoryInfo = { hasMore, threadId: slackThreadId, returnedItems: selected.length };
  if (!slackThreadId) return { conversationText: table, conversationMessages, conversationHistoryInfo };
  const pageMetadata = `scope=current_thread thread_id=${slackThreadId} returned_items=${selected.length} has_more=${hasMore}`;
  return { conversationText: `${pageMetadata}\n${table}`, conversationMessages, conversationHistoryInfo };
}

const RECENT_TOOL_CONTEXT_MESSAGE_WINDOW = 4;
const RECENT_TOOL_CONTEXT_RESULT_LIMIT = 3;

export function formatRecentOrgAgentToolContext(
  messages: Awaited<
    ReturnType<typeof fetchRecentOrgAgentPromptMessages>
  >["messages"]
) {
  const nearestToolMessage = messages
    .slice(-RECENT_TOOL_CONTEXT_MESSAGE_WINDOW)
    .findLast(
      (message) =>
        message.role === "assistant" &&
        Boolean(message.metadata.toolResults?.length)
    );
  if (!nearestToolMessage) return "-";

  const toolResults = (nearestToolMessage.metadata.toolResults ?? []).slice(
    -RECENT_TOOL_CONTEXT_RESULT_LIMIT
  );
  const outcomes = formatPromptTable(
    ["tool", "status", "summary"],
    toolResults.map((result) => [result.name, result.status, result.summary]),
    [120, 40, 500]
  );
  const continuations = toolResults
    .map((result) => formatPromptCell(result.continuationContext, 3_000))
    .filter((value) => value !== "-");
  return [
    outcomes,
    ...(continuations.length > 0
      ? [
          "continuation_facts=Use these exact server-returned identifiers when the user's next message resolves the corresponding missing input.",
          ...continuations,
        ]
      : []),
  ].join("\n");
}

function formatSummaries(
  summaries: Awaited<ReturnType<typeof fetchRecentOrgAgentSummaries>>
) {
  if (summaries.length === 0) return "-";
  return summaries
    .map((summary) => formatPromptCell(summary.content, 4_000))
    .filter(Boolean)
    .join("\n---\n");
}

export function formatOrgAgentContactSummary(
  summary: OrgAgentContactSummary | null
) {
  if (!summary) {
    return [
      "available=false",
      "instruction=연락 요약을 불러오지 못했다. 연락이 없다고 추정하지 말고 자세한 내용은 list_contacts와 read_contact로 확인한다.",
    ].join("\n");
  }
  return [
    "available=true scope=workspace window=rolling_7_days",
    `window_start=${formatPromptKstDateTime(summary.windowStart)} window_end=${formatPromptKstDateTime(summary.asOf)}`,
    `recent_active_drafts=${summary.recentActiveDraftCount}`,
    `recent_sent=${summary.recentSentCount}`,
    `recent_contacts_with_response=${summary.recentResponseContactCount}`,
    `all_time_sent=${summary.allSentCount}`,
    `all_time_contacts_with_response=${summary.allResponseContactCount}`,
    "count_unit=contact_records; response counts are contacts with at least one stored response, not individual reply messages.",
    "instruction=자세한 연락 목록과 개별 연락의 현재 상태·메시지·답장은 list_contacts와 read_contact로 확인한다. 이 집계만으로 특정 연락이 없다고 판단하지 않는다.",
  ].join("\n");
}

/** Reuse the authorized Role already fetched for an agent event, without another tool round. */
export function formatOrgAgentCurrentRoleContext(context: Pick<OrgAgentPromptContext, "roles">, roleId: string) {
  const role = context.roles.find(role => role.roleId === roleId);
  if (!role) return "";
  return formatPromptSection("current_role_details", [
    `Role ${role.roleId}; updated ${formatPromptKstDateTime(role.updatedAt)}`,
    formatPromptSection("role_description", role.description ?? ""),
    formatPromptSection("company_private_hiring_brief", role.request ?? ""),
    formatPromptSection("company_private_criteria", role.criteria.map(criterion =>
      `${criterion.name} (${criterionLevel(criterion)}): ${criterion.criteria}`
    ).join("\n")),
  ].join("\n"));
}

/**
 * Builds the data injected on every LLM call.
 *
 * Intentionally small and predictable:
 * - company information
 * - every role in compact form
 * - the 20 most recent candidates visible in the organization pipeline
 * - workspace contact counts for the rolling last seven days and all time
 * - recent conversation and older summaries
 *
 * Candidate profiles and large role pipelines are never injected here. The
 * model must request those through read_talent/read_role.
 */
type OrgAgentPromptContextArgs = Parameters<typeof readOrgAgentPromptContext>[0];

// The context is one read before the model runs. Its permission, workspace and
// Role reads are shared inside it; every tool afterwards checks access again.
export function buildOrgAgentPromptContext(args: OrgAgentPromptContextArgs) {
  return withOrgReadScope(() => readOrgAgentPromptContext(args));
}

async function readOrgAgentPromptContext(args: {
  admin: OrgAgentAdminClient;
  beforeMessageId?: number | null;
  includeLatestConversation?: boolean;
  conversation: OrgAgentConversationRow;
  currentUserMessageId?: number | null;
  initialDataKinds?: readonly OrgAgentMoreDataKind[];
  includeSharedConversation?: boolean;
  messageType?: string | null;
  readAudience?: OrgAgentReadAudience;
  scopeKey?: string | null;
  slackThreadId?: string | null;
  slackHistoryTruncated?: boolean;
  user: User;
}) {
  const workspaceId = args.conversation.company_workspace_id;
  const {companyAgentIsCorrespondence,companyAgentScope,formatCompanyAgentServiceScope}=await import("@/lib/agentContacts/companyScope");
  const service=companyAgentScope(args.admin);
  const isSlack = args.messageType === "slack" || Boolean(args.slackThreadId);
  const scope: OrgAgentPromptMessageScope = isSlack
    ? { kind: "slack", slackThreadId: text(args.slackThreadId) }
    : { kind: args.includeSharedConversation ? "conversation" : "chat" };
  if (scope.kind === "slack" && !scope.slackThreadId) {
    throw new OrgHttpError(400, "slackThreadId is required for Slack context");
  }
  const scopeKey =
    text(args.scopeKey) ||
    (scope.kind === "slack"
      ? `slack:${scope.slackThreadId}`
      : `chat:${args.conversation.id}`);
  const currentUserMessageId =
    args.currentUserMessageId ?? args.beforeMessageId ?? null;
  const [access, workspace] = await Promise.all([
    readOrgRoleAccess({ admin: args.admin, user: args.user, workspaceId }),
    fetchWorkspaceForOrgAgent({
      admin: args.admin,
      workspaceId,
    }),
  ]);
  // Workspace identity, canonical internal role criteria, and memory presence
  // are authoritative. A failed read aborts rather than pretending there are
  // no roles or memories.
  const notes: string[] = [];
  let pendingUpdateUnavailable = false;
  const rolesPromise = fetchOrgAgentRoles({ admin: args.admin, user: args.user, workspaceId });
  // The pipeline index needs only the Roles, so it reads alongside the rest.
  // The prompt shows identity, Role and stage; criterion grades and meetings are
  // read with read_talent/read_role, so the board is read lean here.
  const pipelinePromise = fetchOrgAgentRoleIds({ admin: args.admin, user: args.user, workspaceId }).then(
    (roleIds) =>
      fetchOrgAgentPipelineSnapshot({
        admin: args.admin,
        audience:
          args.readAudience ??
          (scope.kind === "slack" ? "company_safe" : "caller"),
        lean: true,
        recentLimit: 20,
        roleIds,
        user: args.user,
        workspaceId,
      }).catch((error) => {
        console.warn("[org/agent/context]", {
          error: getLlmErrorMessage(error) || String(error),
          label: "pipeline",
        });
        notes.push(
          "pipeline_unavailable=true reason=read_failed; do not report candidate counts as zero or exact"
        );
        return null;
      }),
    () => null
  );
  const inProgressRoleCreationsPromise =
    scope.kind === "slack"
      ? optionalContext({
          fallback:
            "unavailable=true; do not claim there are no in-progress role creations",
          label: "in_progress_role_creations",
          task: () =>
            formatInProgressSlackRoleCreations({
              admin: args.admin as ReturnType<typeof getSupabaseAdmin>,
              workspaceId,
              user: args.user,
            }),
        })
      : Promise.resolve("-");
  const [
    roles,
    availability,
    summaries,
    messages,
    contactSummary,
    pendingUpdate,
    matchingRuns,
    companyMemory,
    hiringBriefHistory,
    externalCandidates,
    otherSlackAppMessages,
  ] = await Promise.all([
    rolesPromise,
    fetchOrgAgentWorkspaceAvailability({ admin: args.admin, workspace }),
    optionalContext({
      fallback: [],
      label: "conversation_summaries",
      onError: () =>
        notes.push(
          "conversation_summaries_unavailable=true; do not treat older context as empty"
        ),
      task: () =>
        fetchRecentOrgAgentSummaries({
          admin: args.admin,
          conversationId: args.conversation.id,
          limit: 1,
          scope,
        }),
    }),
    optionalContext({
      fallback: { hasMore: false, messages: [], nextCursor: null },
      label: "recent_conversation",
      onError: () =>
        notes.push(
          "recent_conversation_unavailable=true; do not assume there was no prior discussion"
        ),
      task: () =>
        fetchRecentOrgAgentPromptMessages({
          admin: args.admin,
          beforeMessageId: args.includeLatestConversation ? undefined : currentUserMessageId,
          conversationId: args.conversation.id,
          limit: RECENT_CONVERSATION_MESSAGE_LIMIT,
          scope,
        }),
    }),
    optionalContext({
      fallback: null,
      label: "recent_contacts",
      onError: () =>
        notes.push(
          "recent_contacts_unavailable=true; do not infer contact counts or absence; use list_contacts and read_contact for current facts"
        ),
      task: () =>
        fetchOrgAgentContactSummary({
          admin: args.admin,
          user: args.user,
          workspaceId,
        }),
    }),
    optionalContext({
      fallback: null,
      label: "pending_update",
      onError: () => {
        pendingUpdateUnavailable = true;
      },
      task: () =>
        fetchPendingOrgAgentUpdateProposal({
          admin: args.admin,
          scopeKey,
          workspaceId,
        }),
    }),
    optionalContext({fallback:null,label:"matching_runs",
      onError:()=>notes.push("matching run history unavailable; do not infer that no searches ran"),
      task:()=>readMatchingRunHistory({admin:args.admin,workspaceId,user:args.user,roleId:args.conversation.role_id ?? undefined,limit:5})}),
    optionalContext({fallback:null,label:"scoped_company_memory",
      onError:()=>notes.push("범위별 회사 메모리 조회 불가. 저장된 기억이 없다고 해석하지 말고 필요하면 company_memory를 다시 조회한다."),
      task:()=>readCompanyMemory({admin:args.admin,user:args.user,workspaceId,input:{limit:8,...(args.conversation.role_id ? {forRoleId:args.conversation.role_id} : {})}})}),
    args.conversation.role_id ? optionalContext({fallback:null,label:'hiring_brief_history',
      onError:()=>notes.push('확인할 기준 변경 이력 조회 불가. 이력이 없다고 단정하지 말고 hiring_brief_history로 조회한다.'),
      task:()=>readHiringBriefHistory({admin:args.admin,user:args.user,workspaceId,roleId:args.conversation.role_id!,limit:3})}) : Promise.resolve(null),
    // Role-page decisions on external people leave no chat message; this keeps them in every turn.
    args.conversation.role_id && externalSourcingEnabledFor(workspaceId) ? optionalContext({fallback:null,label:"external_candidates",
      onError:()=>notes.push("external candidate status unavailable; read_external_candidates before suggesting anyone from an earlier external search"),
      task:()=>listExternalCandidateStatuses({admin:args.admin,workspaceId,roleId:args.conversation.role_id!})}) : Promise.resolve(null),
    // Only a company user's Slack turn can refer to another app's message.
    scope.kind === "slack" && currentUserMessageId
      ? optionalContext({
          fallback: [],
          label: "other_slack_app_messages",
          task: () =>
            fetchRecentOtherSlackAppPromptMessages({
              admin: args.admin,
              currentUserMessageId,
              limit: OTHER_SLACK_APP_MESSAGE_LIMIT,
              slackThreadId: scope.slackThreadId,
              workspaceId,
            }),
        })
      : Promise.resolve([]),
  ]);
  // Retained data and the next searches need only the Roles; they read while
  // the pipeline index is still loading.
  const retainedMoreDataPromise = (async (): Promise<OrgAgentMoreDataResult | null> => {
  let retainedMoreData: OrgAgentMoreDataResult | null = null;
  if (currentUserMessageId || args.initialDataKinds?.length) {
    try {
      const activations = currentUserMessageId
        ? await fetchActiveOrgAgentRetainedDataActivations({
            admin: args.admin,
            conversationId: args.conversation.id,
            currentUserMessageId,
            scope,
            scopeKey,
          })
        : [];
      if (activations.length > 0 || args.initialDataKinds?.length) {
        const companyDetailsActivation = activations.find(
          (activation) => activation.kind === "company_details"
        );
        retainedMoreData = await getOrgAgentMoreData({
          admin: args.admin,
          user: args.user,
          fullTextKeys: companyDetailsActivation?.fullTextKeys ?? [],
          kinds: [...new Set([
            ...activations.map((activation) => activation.kind),
            ...(args.initialDataKinds ?? []),
          ])].filter(kind => access.scope !== "team" || service?.companyMemory === true || kind !== "workspace_memory"),
          workspaceId,
        });
      }
    } catch (error) {
      console.warn("[org/agent/context]", {
        error: getLlmErrorMessage(error) || String(error),
        label: "retained_more_data",
      });
      notes.push(
        "retained_more_data_unavailable=true reason=read_failed; do not treat the optional data as empty"
      );
    }
  }
  return retainedMoreData;
  })();

  // The same next search the To-do and the chat chip show.
  const nextSearchByRoleIdPromise = readNextScheduledSearches({
    admin: args.admin as any,
    roleIds: roles.map((role) => role.roleId),
    now: new Date(),
  }).catch((error) => {
    console.warn("[org/agent/context]", {
      error: getLlmErrorMessage(error) || String(error),
      label: "next_search",
    });
    return null;
  });
  const [inProgressRoleCreationsText, pipeline, retainedMoreData, nextSearchByRoleId] =
    await Promise.all([
      inProgressRoleCreationsPromise,
      pipelinePromise,
      retainedMoreDataPromise,
      nextSearchByRoleIdPromise,
    ]);
  const formattedRoles = formatRoles(
    roles,
    pipeline?.countsByRoleId ?? null,
    nextSearchByRoleId
  );
  // Only for a Role this member can see (team-scoped access filters `roles`).
  const externalCandidatesText = externalCandidates && roles.some((role) => role.roleId === args.conversation.role_id)
    ? formatExternalCandidateStatuses(externalCandidates)
    : null;
  const defaultLongTextObservations = buildDefaultOrgAgentLongTextObservations({
    pitch: workspace.pitch,
    roleObservations: formattedRoles.emptyLongTextObservations,
    workspaceMemoryAvailable: availability.workspaceMemoryAvailable,
    workspaceRequest: workspace.request,
  });
  const recentRecommendations = Object.assign(pipeline?.recentItems ?? [], {
    recentComplete: pipeline?.recentComplete ?? false,
    returnedItems: pipeline?.returnedItems ?? 0,
  }) as Awaited<ReturnType<typeof fetchRecentOrgAgentRecommendations>>;
  if (args.slackHistoryTruncated) {
    notes.push(
      "Slack API returned a partial thread page. Use only synchronized messages and do not claim unseen replies were reviewed."
    );
  }
  return enforceOrgAgentContextBudget({
    accessText: service ? formatCompanyAgentServiceScope(service, companyAgentIsCorrespondence(args.admin)) : [
      `현재 팀원: ${args.user.user_metadata?.name || args.user.email || args.user.id}`,
      `권한: ${access.authority}`,
      `배정 팀: ${access.teamNames.join(", ") || "없음"}`,
      access.audienceRestricted
        ? "이 공유 대화의 팀 범위로 역할 조회와 설명을 제한한다. 이는 작성자 계정의 팀 배정을 바꾸지 않는다."
        : access.scope === "organization"
        ? "볼 수 있는 역할: Organization의 모든 팀과 역할."
        : "볼 수 있는 역할: 배정된 팀의 역할만. 아래 역할 목록과 조회 도구는 이 범위로 제한된다. 목록 밖 역할의 존재나 내용을 추측하지 않는다.",
      "팀은 볼 수 있는 역할만 정한다. 슬롯·연결·결제는 회사 설정에서 함께 관리한다.",
      "팀 생성·이름 변경·삭제와 팀원·역할 배정, 볼 수 있는 역할 변경은 소유자만 관리한다. 관리자는 허용된 역할을 관리하고 조회자는 조회한다.",
      ...(access.scope === "team" ? ["Organization 공용 메모에는 다른 역할의 맥락이 섞일 수 있어 제공하지 않는다. 배정된 역할의 메모를 사용한다."] : []),
    ].join("\n"),
    companyText: formatOrgAgentCompanyContext({
      companyDetailsAvailable: availability.companyDetailsAvailable,
      companyName: workspace.companyName,
      pitch: workspace.pitch,
      workspaceMemoryAvailable: availability.workspaceMemoryAvailable,
      workspaceRequestExists: Boolean(text(workspace.request)),
    }),
    completeRoleRequestIds: formattedRoles.completeRoleRequestIds,
    contextNotesText: [...notes, ...(matchingRuns ? [formatMatchingRunHistory(matchingRuns)] : []), ...(companyMemory ? [formatCompanyMemory(companyMemory, true)] : []), ...(hiringBriefHistory ? [formatHiringBriefHistory(hiringBriefHistory)] : []), ...(externalCandidatesText ? [externalCandidatesText] : [])].join("\n\n") || "-",
    ...formatOrgAgentConversation(
      messages,
      scope.kind === "slack" ? scope.slackThreadId : null,
      otherSlackAppMessages
    ),
    defaultLongTextObservations,
    inProgressRoleCreationsText,
    pendingUpdateText: pendingUpdateUnavailable
      ? "pending_update_unavailable=true; do not assume that no update is awaiting confirmation"
      : formatPendingOrgAgentUpdateProposal(pendingUpdate),
    recentToolContextText: formatRecentOrgAgentToolContext(messages.messages),
    recentContactsText: formatOrgAgentContactSummary(contactSummary),
    recentRecommendationsText: formatRecentRecommendations(
      recentRecommendations
    ),
    retainedDataText: retainedMoreData
      ? serializeOrgAgentMoreData(retainedMoreData)
      : "-",
    retainedMoreData,
    roles,
    rolesText: formattedRoles.text,
    summariesText: formatSummaries(summaries),
    workspace,
  } satisfies OrgAgentPromptContext);
}

export async function searchOrgAgentMentionCandidates(args: {
  limit?: number;
  offset?: number;
  query?: string | null;
  roleId?: string | null;
  user: User;
  workspaceId: string;
}) {
  const workspaceId = text(args.workspaceId);
  if (!workspaceId) throw new OrgHttpError(400, "workspaceId is required");
  const admin = getSupabaseAdmin();
  await upsertOrgCompanyUser(admin, args.user);
  await assertOrgWorkspacePermission({
    admin,
    permission: "manage_candidates",
    user: args.user,
    workspaceId,
  });

  const result = await getOrgAgentTalents({
    admin,
    includeProfilePicture: true,
    limit: 200,
    limitCap: 200,
    query: args.query,
    roleId: args.roleId,
    user: args.user,
    workspaceId,
  });
  const candidates = filterOrgAgentMentionCandidates({
    candidates: result.items.flatMap((item): OrgAgentMentionCandidate[] => [
      {
        headline: item.candidate.headline,
        label: item.candidate.name,
        profilePicture: item.candidate.profilePicture ?? null,
        recommendedAt: item.recommendedAt,
        recommendationId: item.recommendationId,
        roleId: item.role.roleId,
        roleName: text(item.role.name) || "이름 없는 역할",
        stage: item.stage,
        stageLabel: humanizeOrgStage(item.stage, item.stageLabel),
        subtitle:
          [
            item.role.name,
            humanizeOrgStage(item.stage, item.stageLabel),
            item.candidate.headline,
            item.candidate.email,
          ]
            .filter(Boolean)
            .join(" · ") || item.candidate.talentId,
        talentId: item.candidate.talentId,
      },
    ]),
    query: args.query,
    roleId: args.roleId,
  });
  const limit = Math.max(1, Math.min(Math.floor(Number(args.limit) || 20), 20));
  const offset = Math.max(
    0,
    Math.min(Math.floor(Number(args.offset) || 0), 200)
  );
  const page = candidates.slice(offset, offset + limit);

  return {
    candidates: page,
    hasMore: offset + page.length < candidates.length,
    nextOffset:
      offset + page.length < candidates.length ? offset + page.length : null,
    totalCount: candidates.length,
  };
}

/**
 * Mentions coming from a browser are treated as untrusted IDs. Keep only
 * candidates that have at least one recommendation in this workspace.
 */
export async function filterOrgAgentMentionsForWorkspace(args: {
  admin: OrgAgentAdminClient;
  mentions: OrgAgentMention[];
  user: User;
  workspaceId: string;
}) {
  if (unique(args.mentions.map((mention) => mention.talentId)).length === 0) {
    return [];
  }
  const board = await fetchOrgBoard({
    includeInternalStages: true,
    includeProfileLabels: false,
    user: args.user,
    workspaceId: args.workspaceId,
  });
  return args.mentions.flatMap((mention): OrgAgentMention[] => {
    const candidates = board.items.filter(
      (item) =>
        item.talentId === mention.talentId &&
        (!mention.roleId || item.roleId === mention.roleId)
    );
    const preferred =
      candidates.find(
        (item) => item.recommendationId === mention.recommendationId
      ) ?? candidates[0];
    if (!preferred || !text(mention.displayName)) return [];
    return [
      {
        displayName: text(mention.displayName),
        recommendationId: preferred.recommendationId,
        roleId: preferred.roleId,
        talentId: preferred.talentId,
      },
    ];
  });
}
