import { traceStageStep } from "@/lib/org/stageTiming.server";
import { isCompanyVisibleRole } from "@/lib/org/roleVisibility";
import type { User } from "@supabase/supabase-js";
import { getEmailDomain, INTERNAL_EMAIL_DOMAIN } from "@/lib/internalAccess";
import { orgGeneralConversationTeamScope, readOrgRoleAccess } from "@/lib/org/teamAccess";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import {
  assertOrgWorkspacePermission,
  assertOrgRoleAccess,
  OrgHttpError,
  type OrgRole,
  upsertOrgCompanyUser,
} from "@/lib/org/server";
import { normalizeOrgRoleCriteria } from "@/lib/org/roleCriteria";
import type {
  OrgAgentConversation,
  OrgAgentMention,
  OrgAgentMessage,
  OrgAgentMessageMetadata,
  OrgAgentMessageRole,
  OrgAgentMessageStatus,
  OrgAgentMoreDataKind,
  OrgAgentRetainedDataActivation,
  OrgAgentThinkingLog,
} from "@/lib/org/agent/types";
import { compactOrgAgentThinkingLogs } from "@/lib/org/agent/thinkingLogs";
import type { Json } from "@/types/database.types";
import {
  isOrgAgentRetainedDataActivationActive,
  RETAINED_MORE_DATA_MAX_AGE_HOURS,
} from "@/lib/org/agent/retention";
import {
  mergeOrgAgentMessageMetadata,
  resolveAdoptableSlackUserMessageIdentity,
} from "@/lib/org/agent/messageIdempotency";
import {
  OTHER_SLACK_BOT_MESSAGE_TYPE,
  stripSlackSentUsingAttribution,
} from "@/lib/org/slackMessageText";

export {
  isOrgAgentRetainedDataActivationActive,
  RETAINED_MORE_DATA_MAX_AGE_HOURS,
  RETAINED_MORE_DATA_USER_TURNS,
} from "@/lib/org/agent/retention";

type SupabaseAdminClient = ReturnType<typeof getSupabaseAdmin>;

export type OrgAgentConversationRow = {
  team_id?: string | null;
  team_scope?: string[];
  company_workspace_id: string;
  created_at: string;
  hidden_through_message_id?: number | null;
  id: string;
  last_message_at: string | null;
  last_message_id: number | null;
  metadata: Json;
  role_id: string | null;
  summary_cursor_message_id: number | null;
  title: string | null;
  updated_at: string;
};

export type OrgAgentMessageRow = {
  company_user_id: string | null;
  company_workspace_id: string;
  content: string;
  conversation_id: string;
  created_at: string;
  id: number;
  mentions: Json;
  message_type: string;
  metadata: Json;
  model: string | null;
  role: OrgAgentMessageRole;
  role_id: string | null;
  slack_thread_id?: string | null;
  slack_user_id?: string | null;
  status: OrgAgentMessageStatus;
  thinking_logs: Json;
};

export type OrgAgentPromptMessageScope =
  | { kind: "chat" }
  | { kind: "conversation" }
  | { kind: "slack"; slackThreadId: string };

export type OrgAgentPromptMessageView = {
  content: string;
  createdAt: string;
  id: number;
  metadata: OrgAgentMessageMetadata;
  mentions: OrgAgentMention[];
  role: OrgAgentMessageRole;
  slackThreadId: string | null;
  slackUserId: string | null;
};

export type OrgAgentPromptMessagePage = {
  hasMore: boolean;
  messages: OrgAgentPromptMessageView[];
  nextCursor: string | null;
};

export type OrgAgentStoredRole = OrgRole & {
  hasMemory: boolean;
  isCompanyFirstSearch: boolean;
  memory: string | null;
};

export type OrgAgentWorkspaceData = {
  brief?: string | null;
  careerUrl?: string | null;
  companyDescription: string | null;
  companyDbId?: number | null;
  companyName: string;
  homepageUrl?: string | null;
  linkedinUrl?: string | null;
  logoUrl: string | null;
  pitch: string | null;
  request: string | null;
  updatedAt: string;
  workspaceId: string;
};

export type OrgAgentSummaryRow = {
  company_workspace_id: string;
  content: string;
  conversation_id: string;
  created_at: string;
  id: number;
  message_count: number;
  metadata: Json;
  model: string | null;
  role_id: string | null;
  slack_thread_id: string | null;
  source_end_message_id: number;
  source_start_message_id: number;
};

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeMention(value: unknown): OrgAgentMention | null {
  if (!isRecord(value)) return null;
  const talentId = normalizeText(value.talentId);
  const displayName = normalizeText(value.displayName);
  if (!talentId || !displayName) return null;
  return {
    displayName,
    recommendationId: normalizeText(value.recommendationId) || null,
    roleId: normalizeText(value.roleId) || null,
    talentId,
  };
}

function safeMentions(value: unknown): OrgAgentMention[] {
  if (!Array.isArray(value)) return [];
  const mentions: OrgAgentMention[] = [];
  for (const item of value) {
    const mention = safeMention(item);
    if (mention) mentions.push(mention);
  }
  return mentions.slice(0, 20);
}

function safeThinkingLogs(value: unknown): OrgAgentThinkingLog[] {
  if (!Array.isArray(value)) return [];
  return compactOrgAgentThinkingLogs(
    value.flatMap((item): OrgAgentThinkingLog[] => {
      if (!isRecord(item)) return [];
      const at = normalizeText(item.at);
      const id = normalizeText(item.id);
      const label = normalizeText(item.label);
      if (!at || !label) return [];
      const status =
        item.status === "running" ||
        item.status === "done" ||
        item.status === "error"
          ? item.status
          : undefined;
      const icon =
        item.icon === "read" ||
        item.icon === "write" ||
        item.icon === "send" ||
        item.icon === "run" ||
        item.icon === "search" ||
        item.icon === "link"
          ? item.icon
          : undefined;
      return [
        { at, ...(id ? { id } : {}), ...(icon ? { icon } : {}), label, status },
      ];
    }),
    20
  );
}

function safeMetadata(value: unknown): OrgAgentMessageMetadata {
  return isRecord(value) ? (value as OrgAgentMessageMetadata) : {};
}

function safeRetainedDataActivations(
  value: unknown
): OrgAgentRetainedDataActivation[] {
  if (!Array.isArray(value)) return [];
  const allowedKinds = new Set<OrgAgentMoreDataKind>([
    "members",
    "company_details",
    "workspace_memory",
  ]);
  return value.flatMap((item): OrgAgentRetainedDataActivation[] => {
    if (!isRecord(item)) return [];
    const kind = normalizeText(item.kind) as OrgAgentMoreDataKind;
    const scopeKey = normalizeText(item.scopeKey);
    const activatedByUserMessageId = Number(item.activatedByUserMessageId);
    if (
      !allowedKinds.has(kind) ||
      !scopeKey ||
      !Number.isSafeInteger(activatedByUserMessageId) ||
      activatedByUserMessageId <= 0
    ) {
      return [];
    }
    return [
      {
        activatedAt: normalizeText(item.activatedAt) || null,
        activatedByUserMessageId,
        fullTextKeys: Array.isArray(item.fullTextKeys)
          ? Array.from(
              new Set(
                item.fullTextKeys
                  .map(normalizeText)
                  .filter(Boolean)
                  .slice(0, 10)
              )
            )
          : [],
        kind,
        scopeKey,
      },
    ];
  });
}

function applyPromptMessageScope(
  query: any,
  scope: OrgAgentPromptMessageScope
) {
  if (scope.kind === "slack") {
    return query
      .eq("message_type", "slack")
      .eq("slack_thread_id", scope.slackThreadId);
  }
  return scope.kind === "conversation"
    ? query.in("message_type", ["chat", "slack"]).is("metadata->companyEventUiDuplicateOf", null)
    : query.eq("message_type", "chat");
}

function normalizeMessageStatus(value: unknown): OrgAgentMessageStatus {
  return value === "pending" || value === "failed" ? value : "completed";
}

export function toOrgAgentConversation(
  row: OrgAgentConversationRow
): OrgAgentConversation {
  return {
    conversationId: row.id,
    roleId: row.role_id,
    title: row.title ?? null,
    workspaceId: row.company_workspace_id,
  };
}

export function toOrgAgentMessage(row: OrgAgentMessageRow): OrgAgentMessage {
  const storedMetadata = safeMetadata(row.metadata);
  const visibleMetadata = { ...storedMetadata };
  delete visibleMetadata.roleCreationAttachments;
  delete visibleMetadata.slackFileAttachments;
  delete visibleMetadata.slackRoleCreationBootstrap;
  if (Array.isArray(visibleMetadata.toolResults))
    visibleMetadata.toolResults = visibleMetadata.toolResults.map(
      ({ diagnostic: _diagnostic, ...result }) => result
    );
  return {
    authorUserId: row.company_user_id ?? null,
    content: row.content ?? "",
    createdAt: row.created_at,
    id: Number(row.id),
    mentions: safeMentions(row.mentions),
    metadata: visibleMetadata,
    model: row.model ?? null,
    role: row.role,
    sourceSurface: row.message_type === "slack" ? "slack" : "web",
    status: normalizeMessageStatus(row.status),
    thinkingLogs: safeThinkingLogs(row.thinking_logs),
  };
}

export async function ensureOrgAgentConversation(args: {
  user: User;
  workspaceId: string;
}): Promise<{
  admin: SupabaseAdminClient;
  conversation: OrgAgentConversationRow;
}> {
  const admin = getSupabaseAdmin();
  const workspaceId = normalizeText(args.workspaceId);
  if (!workspaceId) throw new OrgHttpError(400, "workspaceId is required");

  await upsertOrgCompanyUser(admin, args.user);
  await assertOrgWorkspacePermission({
    admin,
    permission: "manage_candidates",
    user: args.user,
    workspaceId,
  });

  const access = await readOrgRoleAccess({ admin, user: args.user, workspaceId });
  if (access.scope === "team" && !access.teamIds.length) throw new OrgHttpError(403, "소유자에게 팀 배정을 요청해 주세요.");
  const teamScope = orgGeneralConversationTeamScope(access);
  const teamId = teamScope.length === 1 ? teamScope[0] : null;
  const { data: existing, error: existingError } = await (
    admin.from("company_conversations" as any) as any
  )
    .select(
      "id, company_workspace_id, role_id, team_id, team_scope, title, last_message_at, last_message_id, summary_cursor_message_id, metadata, created_at, updated_at"
    )
    .eq("company_workspace_id", workspaceId)
    .is("role_id", null)
    .eq("team_scope", `{${teamScope.join(",")}}`)
    .maybeSingle();

  if (existingError) throw existingError;
  if (existing) {
    return { admin, conversation: existing as OrgAgentConversationRow };
  }

  const now = new Date().toISOString();
  const { data, error } = await (
    admin.from("company_conversations" as any) as any
  )
    .insert({
      company_workspace_id: workspaceId,
      team_id: teamId,
      team_scope: teamScope,
      created_at: now,
      metadata: {},
      role_id: null,
      title: null,
      updated_at: now,
    })
    .select(
      "id, company_workspace_id, role_id, team_id, team_scope, title, last_message_at, last_message_id, summary_cursor_message_id, metadata, created_at, updated_at"
    )
    .single();

  if (!error) {
    return { admin, conversation: data as OrgAgentConversationRow };
  }

  if ((error as { code?: string }).code !== "23505") throw error;

  const { data: raced, error: racedError } = await (
    admin.from("company_conversations" as any) as any
  )
    .select(
      "id, company_workspace_id, role_id, team_id, team_scope, title, last_message_at, last_message_id, summary_cursor_message_id, metadata, created_at, updated_at"
    )
    .eq("company_workspace_id", workspaceId)
    .is("role_id", null)
    .eq("team_scope", `{${teamScope.join(",")}}`)
    .single();

  if (racedError) throw racedError;
  return { admin, conversation: raced as OrgAgentConversationRow };
}

/**
 * Returns the conversation owned by one role. It contains /org/role chat and
 * role-scoped Slack notifications and thread replies. Workspace-wide chat and
 * cross-role Slack summaries remain in the role_id-null conversation.
 */
export async function ensureOrgRoleCreationConversation(args: {
  allowCompletedRole?: boolean;
  user: User;
  roleId: string;
  workspaceId: string;
}): Promise<{
  admin: SupabaseAdminClient;
  conversation: OrgAgentConversationRow;
}> {
  const admin = getSupabaseAdmin();
  const workspaceId = normalizeText(args.workspaceId);
  const roleId = normalizeText(args.roleId);
  if (!workspaceId || !roleId) {
    throw new OrgHttpError(400, "workspaceId and roleId are required");
  }

  await traceStageStep("ensureOrgRoleCreationConversation:401", async () => (upsertOrgCompanyUser(admin, args.user)));
  await traceStageStep("ensureOrgRoleCreationConversation:402", async () => (assertOrgRoleAccess({ admin, permission: "manage_candidates", user: args.user, workspaceId, roleId })));

  const { data: role, error: roleError } = await traceStageStep("ensureOrgRoleCreationConversation:404", async () => ((
    admin.from("company_roles" as any) as any
  )
    .select("role_id, status")
    .eq("company_workspace_id", workspaceId)
    .eq("role_id", roleId)
    .eq("source_type", "internal")
    .not("is_expired", "is", true)
    .maybeSingle()));
  if (roleError) throw roleError;
  if (!role) throw new OrgHttpError(404, "Role not found");
  const roleStatus = normalizeText(role.status).toLowerCase();
  if (roleStatus !== "draft" && !args.allowCompletedRole) {
    throw new OrgHttpError(409, "Role creation is already complete");
  }

  const select =
    "id, company_workspace_id, role_id, title, last_message_at, last_message_id, summary_cursor_message_id, metadata, created_at, updated_at";
  const { data: existing, error: existingError } = await traceStageStep("ensureOrgRoleCreationConversation:422", async () => ((
    admin.from("company_conversations" as any) as any
  )
    .select(select)
    .eq("company_workspace_id", workspaceId)
    .eq("role_id", roleId)
    .maybeSingle()));
  if (existingError) throw existingError;
  if (existing) {
    return { admin, conversation: existing as OrgAgentConversationRow };
  }

  const now = new Date().toISOString();
  const metadata = {
    confirmedAssigneeUserId: null,
    confirmedSlackChannelIds: [],
    pendingConfirmationMessageId: null,
    phase: roleStatus === "draft" ? "collecting" : "completed",
    scope: "role_creation",
  };
  const { data, error } = await traceStageStep("ensureOrgRoleCreationConversation:442", async () => ((
    admin.from("company_conversations" as any) as any
  )
    .insert({
      company_workspace_id: workspaceId,
      created_at: now,
      metadata,
      role_id: roleId,
      title: "새 역할 등록",
      updated_at: now,
    })
    .select(select)
    .single()));
  if (!error) {
    return { admin, conversation: data as OrgAgentConversationRow };
  }
  if ((error as { code?: string }).code !== "23505") throw error;

  const { data: raced, error: racedError } = await traceStageStep("ensureOrgRoleCreationConversation:460", async () => ((
    admin.from("company_conversations" as any) as any
  )
    .select(select)
    .eq("company_workspace_id", workspaceId)
    .eq("role_id", roleId)
    .single()));
  if (racedError) throw racedError;
  return { admin, conversation: raced as OrgAgentConversationRow };
}

async function findOrgRoleConversationForRead(args: {
  roleId: string;
  user: User;
  workspaceId: string;
}): Promise<{
  admin: SupabaseAdminClient;
  conversation: OrgAgentConversationRow | null;
  roleId: string;
  workspaceId: string;
}> {
  const admin = getSupabaseAdmin();
  const workspaceId = normalizeText(args.workspaceId);
  const roleId = normalizeText(args.roleId);
  if (!workspaceId || !roleId) {
    throw new OrgHttpError(400, "workspaceId and roleId are required");
  }

  await assertOrgRoleAccess({ admin, permission: "view", user: args.user, workspaceId, roleId });

  const { data: role, error: roleError } = await (
    admin.from("company_roles" as any) as any
  )
    .select("role_id")
    .eq("company_workspace_id", workspaceId)
    .eq("role_id", roleId)
    .eq("source_type", "internal")
    .not("is_expired", "is", true)
    .maybeSingle();
  if (roleError) throw roleError;
  if (!role) throw new OrgHttpError(404, "Role not found");

  const { data: conversation, error: conversationError } = await (
    admin.from("company_conversations" as any) as any
  )
    .select(
      "id, company_workspace_id, role_id, title, last_message_at, last_message_id, hidden_through_message_id, summary_cursor_message_id, metadata, created_at, updated_at"
    )
    .eq("company_workspace_id", workspaceId)
    .eq("role_id", roleId)
    .maybeSingle();
  if (conversationError) throw conversationError;

  return {
    admin,
    conversation: (conversation as OrgAgentConversationRow | null) ?? null,
    roleId,
    workspaceId,
  };
}

export async function fetchOrgAgentMessages(args: {
  beforeMessageId?: number | null;
  limit?: number | null;
  mode?: "general" | "role" | "role_creation";
  roleId?: string | null;
  user: User;
  workspaceId: string;
}) {
  const roleScoped = args.mode === "role_creation" || args.mode === "role";
  const scoped = roleScoped
    ? await findOrgRoleConversationForRead({
        roleId: normalizeText(args.roleId),
        user: args.user,
        workspaceId: args.workspaceId,
      })
    : await ensureOrgAgentConversation(args);
  const { admin, conversation } = scoped;
  if (!conversation) {
    return {
      conversation: {
        conversationId: "",
        roleId: roleScoped ? normalizeText(args.roleId) || null : null,
        title: null,
        workspaceId: normalizeText(args.workspaceId),
      },
      hasMore: false,
      latestUserMessageAt: null,
      messages: [],
      nextCursor: null,
      ok: true as const,
    };
  }
  const limit = Math.min(Math.max(args.limit ?? 30, 1), 80);
  const hiddenThroughMessageId = roleScoped
    ? conversation.hidden_through_message_id
    : null;
  const hideInternalAuthors =
    roleScoped && getEmailDomain(args.user.email) !== INTERNAL_EMAIL_DOMAIN;
  const selectVisibleMessages = (columns: string) => {
    const query = (admin.from("company_messages" as any) as any).select(
      hideInternalAuthors
        ? `${columns}, internal_author:company_users!company_messages_company_user_id_fkey()`
        : columns
    )
      .eq("message_type", "chat")
      .is("metadata->companyEventUiDuplicateOf", null);
    // Anti-join before pagination, preserving messages without a human author.
    return hideInternalAuthors
      ? query
          .ilike("internal_author.email", `%@${INTERNAL_EMAIL_DOMAIN}`)
          .is("internal_author", null)
      : query;
  };
  let query = selectVisibleMessages(
    "id, conversation_id, company_workspace_id, role_id, company_user_id, role, content, message_type, model, status, mentions, thinking_logs, metadata, created_at"
  )
    .eq("conversation_id", conversation.id)
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (hiddenThroughMessageId != null) {
    query = query.gt("id", hiddenThroughMessageId);
  }

  if (typeof args.beforeMessageId === "number" && args.beforeMessageId > 0) {
    query = query.lt("id", args.beforeMessageId);
  }

  const { data, error } = await query;
  if (error) throw error;
  let latestUserMessageQuery = selectVisibleMessages("created_at")
    .eq("conversation_id", conversation.id)
    .eq("role", "user")
    .order("id", { ascending: false })
    .limit(1);
  if (hiddenThroughMessageId != null) {
    latestUserMessageQuery = latestUserMessageQuery.gt(
      "id",
      hiddenThroughMessageId
    );
  }
  const { data: latestUserMessage, error: latestUserMessageError } =
    await latestUserMessageQuery.maybeSingle();
  if (latestUserMessageError) throw latestUserMessageError;
  const rows = ((data ?? []) as OrgAgentMessageRow[]).slice(0, limit);
  const messages = rows.reverse().map(toOrgAgentMessage);
  const hasMore = (data ?? []).length > limit;

  return {
    conversation: toOrgAgentConversation(conversation),
    hasMore,
    latestUserMessageAt: normalizeText(latestUserMessage?.created_at) || null,
    messages,
    nextCursor: hasMore ? (messages[0]?.id ?? null) : null,
    ok: true as const,
  };
}

export async function insertOrgAgentMessage(args: {
  admin: SupabaseAdminClient;
  content: string;
  conversation: OrgAgentConversationRow;
  mentions?: OrgAgentMention[];
  messageType?: string;
  metadata?: OrgAgentMessageMetadata;
  model?: string | null;
  role: OrgAgentMessageRole;
  roleId?: string | null;
  slackMessageTs?: string | null;
  slackThreadId?: string | null;
  slackUserId?: string | null;
  status?: OrgAgentMessageStatus;
  thinkingLogs?: OrgAgentThinkingLog[];
  userId?: string | null;
}) {
  const now = new Date().toISOString();
  const messageType = args.messageType ?? "chat";
  const { data, error } = await (
    args.admin.from("company_messages" as any) as any
  )
    .insert({
      company_user_id: args.userId ?? null,
      company_workspace_id: args.conversation.company_workspace_id,
      content: args.content,
      conversation_id: args.conversation.id,
      created_at: now,
      mentions: (args.mentions ?? []) as unknown as Json,
      message_type: messageType,
      metadata: (args.metadata ?? {}) as Json,
      model: args.model ?? null,
      role: args.role,
      role_id: args.roleId ?? null,
      slack_message_ts: args.slackMessageTs ?? null,
      slack_thread_id: args.slackThreadId ?? null,
      slack_user_id: args.slackUserId ?? null,
      status: args.status ?? "completed",
      thinking_logs: (args.thinkingLogs ?? []) as unknown as Json,
    })
    .select(
      "id, conversation_id, company_workspace_id, role_id, company_user_id, role, content, message_type, model, status, mentions, thinking_logs, metadata, created_at"
    )
    .single();

  let row: OrgAgentMessageRow;
  if (!error) {
    row = data as OrgAgentMessageRow;
  } else {
    const identity = resolveAdoptableSlackUserMessageIdentity({
      content: args.content,
      conversationId: args.conversation.id,
      errorCode: (error as { code?: string }).code,
      messageType,
      role: args.role,
      slackMessageTs: args.slackMessageTs,
      slackThreadId: args.slackThreadId,
      workspaceId: args.conversation.company_workspace_id,
    });
    if (!identity) throw error;

    // The Slack Events API and a worker retry can race to persist the same
    // user message. Adopt only the exact timestamp row; a timestamp collision
    // with different scope or content remains a hard conflict.
    const { data: existing, error: existingError } = await (
      args.admin.from("company_messages" as any) as any
    )
      .select(
        "id, conversation_id, company_workspace_id, role_id, company_user_id, role, content, message_type, model, status, mentions, thinking_logs, metadata, created_at"
      )
      .eq("message_type", identity.messageType)
      .eq("slack_thread_id", identity.slackThreadId)
      .eq("slack_message_ts", identity.slackMessageTs)
      .eq("conversation_id", identity.conversationId)
      .eq("company_workspace_id", identity.workspaceId)
      .eq("role", identity.role)
      .eq("content", identity.content)
      .maybeSingle();

    if (existingError) throw existingError;
    if (!existing) throw error;
    row = existing as OrgAgentMessageRow;

    const mergedMetadata = mergeOrgAgentMessageMetadata(
      row.metadata,
      args.metadata
    );
    if (mergedMetadata.changed) {
      const { error: metadataError } = await (
        args.admin.from("company_messages" as any) as any
      )
        .update({ metadata: mergedMetadata.metadata as Json })
        .eq("id", row.id);
      if (metadataError) throw metadataError;
      row = {
        ...row,
        metadata: mergedMetadata.metadata as Json,
      };
    }
  }

  const { error: conversationError } = await (
    args.admin.from("company_conversations" as any) as any
  )
    .update({
      last_message_at: row.created_at,
      last_message_id: row.id,
      updated_at: row.created_at,
    })
    .eq("id", args.conversation.id);

  if (conversationError) throw conversationError;
  return toOrgAgentMessage(row);
}

function toPromptMessageView(row: {
  content: string;
  created_at: string;
  id: number;
  message_type?: string;
  metadata: Json;
  mentions: Json;
  role: OrgAgentMessageRole;
  slack_thread_id: string | null;
  slack_user_id: string | null;
}): OrgAgentPromptMessageView {
  return {
    content:
      row.message_type === "slack"
        ? stripSlackSentUsingAttribution(row.content)
        : (row.content ?? ""),
    createdAt: row.created_at,
    id: Number(row.id),
    metadata: isRecord(row.metadata)
      ? (row.metadata as OrgAgentMessageMetadata)
      : {},
    mentions: safeMentions(row.mentions),
    role: row.role,
    slackThreadId: normalizeText(row.slack_thread_id) || null,
    slackUserId: normalizeText(row.slack_user_id) || null,
  };
}

export async function fetchRecentOrgAgentPromptMessages(args: {
  admin: SupabaseAdminClient;
  beforeMessageId?: number | null;
  conversationId: string;
  limit?: number;
  scope?: OrgAgentPromptMessageScope;
}): Promise<OrgAgentPromptMessagePage> {
  const scope = args.scope ?? { kind: "chat" };
  const limit = args.limit ?? 16;
  let query = (args.admin.from("company_messages" as any) as any)
    .select(
      "id, role, content, created_at, mentions, metadata, message_type, slack_thread_id, slack_user_id"
    )
    .eq("conversation_id", args.conversationId)
    .order("id", { ascending: false });

  query = applyPromptMessageScope(query, scope);

  if (args.beforeMessageId) {
    query = query.lt("id", args.beforeMessageId);
  }

  const { data, error } = await query.limit(limit + 1);

  if (error) throw error;
  const rows = (data ?? []) as Array<{
    content: string;
    created_at: string;
    id: number;
    metadata: Json;
    message_type: string;
    mentions: Json;
    role: OrgAgentMessageRole;
    slack_thread_id: string | null;
    slack_user_id: string | null;
  }>;
  const selected = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  return {
    hasMore,
    messages: selected.reverse().map(toPromptMessageView),
    nextCursor: null,
  };
}

export async function findOrgAgentSlackUserMessage(args: {
  adoptInto?: {
    conversation: OrgAgentConversationRow;
    roleId: string | null;
    userId?: string | null;
  };
  admin: SupabaseAdminClient;
  slackMessageTs: string;
  slackThreadId: string;
  workspaceId: string;
}) {
  const select =
    "id, conversation_id, company_workspace_id, role_id, company_user_id, role, content, message_type, model, status, mentions, thinking_logs, metadata, created_at";
  const findOne = async (conversationId?: string) => {
    let query = (args.admin.from("company_messages" as any) as any)
      .select(select)
      .eq("company_workspace_id", args.workspaceId)
      .eq("message_type", "slack")
      .eq("role", "user")
      .eq("slack_thread_id", args.slackThreadId)
      .eq("slack_message_ts", args.slackMessageTs);
    if (conversationId) query = query.eq("conversation_id", conversationId);
    const { data, error } = await query
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data as OrgAgentMessageRow | null;
  };

  const target = args.adoptInto;
  const data =
    (target ? await findOne(target.conversation.id) : null) ??
    (await findOne());
  if (!data) return null;

  let row = data as OrgAgentMessageRow;
  if (
    target &&
    (row.conversation_id !== target.conversation.id ||
      row.role_id !== target.roleId ||
      (target.userId !== undefined && row.company_user_id !== target.userId))
  ) {
    const previousConversationId = row.conversation_id;
    const { data: moved, error: moveError } = await (
      args.admin.from("company_messages" as any) as any
    )
      .update({
        ...(target.userId !== undefined
          ? { company_user_id: target.userId }
          : {}),
        conversation_id: target.conversation.id,
        role_id: target.roleId,
      })
      .eq("id", row.id)
      .eq("company_workspace_id", args.workspaceId)
      .eq("message_type", "slack")
      .eq("role", "user")
      .eq("slack_thread_id", args.slackThreadId)
      .eq("slack_message_ts", args.slackMessageTs)
      .select(
        "id, conversation_id, company_workspace_id, role_id, company_user_id, role, content, message_type, model, status, mentions, thinking_logs, metadata, created_at"
      )
      .single();
    if (moveError) {
      if ((moveError as { code?: string }).code !== "23505") throw moveError;
      // Another worker may have populated the target conversation after the
      // first lookup. Reuse that row instead of surfacing an idempotency race.
      const concurrentTarget = await findOne(target.conversation.id);
      if (!concurrentTarget) throw moveError;
      row = concurrentTarget;
    } else {
      row = moved as OrgAgentMessageRow;

      for (const conversationId of new Set([
        previousConversationId,
        target.conversation.id,
      ])) {
        const { data: latest, error: latestError } = await (
          args.admin.from("company_messages" as any) as any
        )
          .select("id, created_at")
          .eq("conversation_id", conversationId)
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (latestError) throw latestError;
        const { error: conversationError } = await (
          args.admin.from("company_conversations" as any) as any
        )
          .update({
            last_message_at: latest?.created_at ?? null,
            last_message_id: latest?.id ?? null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", conversationId);
        if (conversationError) throw conversationError;
      }
    }
  }

  return toOrgAgentMessage(row);
}

export async function fetchRecentOrgAgentSlackThreadPromptMessages(args: {
  admin: SupabaseAdminClient;
  beforeMessageId?: number | null;
  limit?: number;
  slackThreadId: string;
  workspaceId: string;
}): Promise<OrgAgentPromptMessagePage> {
  const limit = args.limit ?? 20;
  let query = (args.admin.from("company_messages" as any) as any)
    .select(
      "id, role, content, created_at, mentions, metadata, message_type, slack_thread_id, slack_user_id"
    )
    .eq("company_workspace_id", args.workspaceId)
    .eq("message_type", "slack")
    .eq("slack_thread_id", args.slackThreadId)
    .order("id", { ascending: false });
  if (args.beforeMessageId) query = query.lt("id", args.beforeMessageId);
  const { data, error } = await query.limit(limit + 1);
  if (error) throw error;
  const rows = (data ?? []) as Array<{
    content: string;
    created_at: string;
    id: number;
    metadata: Json;
    message_type: string;
    mentions: Json;
    role: OrgAgentMessageRole;
    slack_thread_id: string | null;
    slack_user_id: string | null;
  }>;
  const selected = rows.slice(0, limit);
  return {
    hasMore: rows.length > limit,
    messages: selected.reverse().map(toPromptMessageView),
    nextCursor: null,
  };
}

/**
 * Other Slack apps' messages in one thread, posted no later than the current
 * company user message (by Slack time, since sync can store them late).
 */
export async function fetchRecentOtherSlackAppPromptMessages(args: {
  admin: SupabaseAdminClient;
  currentUserMessageId: number;
  limit: number;
  slackThreadId: string;
  workspaceId: string;
}): Promise<OrgAgentPromptMessageView[]> {
  const { data: current, error: currentError } = await (
    args.admin.from("company_messages" as any) as any
  )
    .select("created_at, slack_message_ts")
    .eq("id", args.currentUserMessageId)
    .eq("company_workspace_id", args.workspaceId)
    .maybeSingle();
  if (currentError) throw currentError;
  const slackSeconds = Number(
    normalizeText(current?.slack_message_ts).split(".")[0]
  );
  const postedAt =
    Number.isFinite(slackSeconds) && slackSeconds > 0
      ? new Date(slackSeconds * 1_000).toISOString()
      : normalizeText(current?.created_at);
  if (!postedAt) return [];
  const { data, error } = await (
    args.admin.from("company_messages" as any) as any
  )
    .select(
      "id, role, content, created_at, mentions, metadata, message_type, slack_thread_id, slack_user_id"
    )
    .eq("company_workspace_id", args.workspaceId)
    .eq("message_type", OTHER_SLACK_BOT_MESSAGE_TYPE)
    .eq("slack_thread_id", args.slackThreadId)
    .lte("created_at", postedAt)
    .order("created_at", { ascending: false })
    .limit(args.limit);
  if (error) throw error;
  return (
    (data ?? []) as Array<{
      content: string;
      created_at: string;
      id: number;
      metadata: Json;
      message_type: string;
      mentions: Json;
      role: OrgAgentMessageRole;
      slack_thread_id: string | null;
      slack_user_id: string | null;
    }>
  )
    .reverse()
    .map(toPromptMessageView);
}

export async function countStartedCompanyAgentTurns(args: {
  activatedByUserMessageId: number;
  admin: SupabaseAdminClient;
  conversationId: string;
  currentUserMessageId: number;
  scope: OrgAgentPromptMessageScope;
}) {
  let query = (args.admin.from("company_messages" as any) as any)
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", args.conversationId)
    .eq("role", "user")
    .gt("id", args.activatedByUserMessageId)
    .lte("id", args.currentUserMessageId)
    .contains("metadata", {
      source:
        args.scope.kind === "slack" ? "org_agent_slack_user" : "org_agent_user",
    });
  query = applyPromptMessageScope(query, args.scope);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

/**
 * Resolves get_more_data auto-load leases. The stored metadata is only a
 * selector; callers re-read the selected data so retained context never
 * freezes an old database snapshot.
 */
export async function fetchActiveOrgAgentRetainedDataActivations(args: {
  admin: SupabaseAdminClient;
  conversationId: string;
  currentUserMessageId: number;
  now?: Date;
  scope: OrgAgentPromptMessageScope;
  scopeKey: string;
}) {
  const now = args.now ?? new Date();
  const oldest = new Date(
    now.getTime() - RETAINED_MORE_DATA_MAX_AGE_HOURS * 60 * 60 * 1_000
  ).toISOString();
  let query = (args.admin.from("company_messages" as any) as any)
    .select("id, created_at, metadata")
    .eq("conversation_id", args.conversationId)
    .eq("role", "assistant")
    .lt("id", args.currentUserMessageId)
    .gte("created_at", oldest)
    .order("id", { ascending: false })
    .limit(100);
  query = applyPromptMessageScope(query, args.scope);
  const { data, error } = await query;
  if (error) throw error;

  const latestByKind = new Map<
    OrgAgentMoreDataKind,
    OrgAgentRetainedDataActivation
  >();
  for (const row of (data ?? []) as Array<{
    created_at: string;
    metadata: Json;
  }>) {
    const metadata = safeMetadata(row.metadata);
    for (const activation of safeRetainedDataActivations(
      metadata.retainedDataActivations
    )) {
      if (
        activation.scopeKey !== args.scopeKey ||
        latestByKind.has(activation.kind)
      ) {
        continue;
      }
      const activatedAt = new Date(activation.activatedAt || row.created_at);
      if (
        !Number.isFinite(activatedAt.getTime()) ||
        now.getTime() - activatedAt.getTime() >
          RETAINED_MORE_DATA_MAX_AGE_HOURS * 60 * 60 * 1_000
      ) {
        continue;
      }
      latestByKind.set(activation.kind, {
        ...activation,
        activatedAt: activatedAt.toISOString(),
      });
    }
  }

  const active: OrgAgentRetainedDataActivation[] = [];
  for (const kind of [
    "members",
    "company_details",
    "workspace_memory",
  ] as const) {
    const activation = latestByKind.get(kind);
    if (!activation) continue;
    const turns = await countStartedCompanyAgentTurns({
      activatedByUserMessageId: activation.activatedByUserMessageId,
      admin: args.admin,
      conversationId: args.conversationId,
      currentUserMessageId: args.currentUserMessageId,
      scope: args.scope,
    });
    if (
      isOrgAgentRetainedDataActivationActive({
        activatedAt: activation.activatedAt!,
        now,
        startedUserTurns: turns,
      })
    ) {
      active.push(activation);
    }
  }
  return active;
}

export async function fetchRecentOrgAgentSummaries(args: {
  admin: SupabaseAdminClient;
  conversationId: string;
  limit?: number;
  scope?: OrgAgentPromptMessageScope;
}) {
  const scope = args.scope ?? { kind: "chat" };
  let query = (args.admin.from("company_conversation_summaries" as any) as any)
    .select(
      "id, conversation_id, company_workspace_id, role_id, slack_thread_id, source_start_message_id, source_end_message_id, message_count, content, model, metadata, created_at"
    )
    .eq("conversation_id", args.conversationId)
    .order("source_end_message_id", { ascending: false });

  query =
    scope.kind === "slack"
      ? query.eq("slack_thread_id", scope.slackThreadId)
      : query
          .is("slack_thread_id", null)
          .contains("metadata", { scope: "chat" });

  const { data, error } = await query.limit(args.limit ?? 3);

  if (error) throw error;
  return ((data ?? []) as OrgAgentSummaryRow[]).reverse();
}

export async function fetchRoleForOrgAgent(args: {
  admin: SupabaseAdminClient;
  includeCriteria?: boolean;
  includeMemory?: boolean;
  roleId: string;
  workspaceId: string;
}): Promise<OrgAgentStoredRole> {
  const { data, error } = await (args.admin.from("company_roles" as any) as any)
    .select(
      "role_id, company_internal_roles(is_harper_tailored_role), company_role_assignees(company_users(email)), company_workspace_id, name, external_jd_url, description, salary_range, status, type, location_text, work_mode, created_at, updated_at"
    )
    .eq("company_workspace_id", args.workspaceId)
    .eq("role_id", args.roleId)
    .eq("source_type", "internal")
    .not("is_expired", "is", true)
    .maybeSingle();

  if (error) throw error;
  if (!data || !isCompanyVisibleRole(data)) throw new OrgHttpError(404, "Role not found");
  const row = data as {
    company_workspace_id: string;
    created_at: string;
    description: string | null;
    external_jd_url: string | null;
    location_text: string | null;
    name: string;
    role_id: string;

    salary_range: string | null;
    status: string | null;
    type: string[] | null;
    updated_at: string;
    work_mode: string | null;
  };
  const [internalResult, memoryResult] = await Promise.all([
    (args.admin.from("company_internal_roles" as any) as any)
      .select(
        args.includeCriteria === false
          ? "team_id, is_company_first_search, intro_search_date, intro_search_time"
          : "team_id, request, criteria, is_company_first_search, intro_search_date, intro_search_time"
      )
      .eq("role_id", args.roleId)
      .maybeSingle(),
    args.includeMemory === false
      ? Promise.resolve({ data: null, error: null })
      : (args.admin.from("company_memories" as any) as any)
          .select("content")
          .eq("company_workspace_id", args.workspaceId)
          .eq("role_id", args.roleId)
          .maybeSingle(),
  ]);
  if (internalResult.error) throw internalResult.error;
  if (memoryResult.error) throw memoryResult.error;
  const memory = normalizeText(memoryResult.data?.content) || null;
  return {
    teamId: internalResult.data?.team_id ?? null,
    criteria: normalizeOrgRoleCriteria(internalResult.data?.criteria),
    isCompanyFirstSearch: internalResult.data?.is_company_first_search === true,
    introSearchDate: internalResult.data?.intro_search_date ?? ["Mon", "Wed", "Fri"],
    introSearchTime: internalResult.data?.intro_search_time ?? 9,
    createdAt: row.created_at,
    description: row.description ?? null,
    employmentTypes: Array.isArray(row.type) ? row.type : [],
    externalJdUrl: row.external_jd_url ?? null,
    locationText: row.location_text ?? null,
    name: row.name,
    hasMemory: Boolean(memory),
    memory,
    request: normalizeText(internalResult.data?.request) || null,
    roleId: row.role_id,
    salaryRange: row.salary_range ?? null,
    status: row.status ?? null,
    updatedAt: row.updated_at,
    workMode: row.work_mode ?? null,
    workspaceId: row.company_workspace_id,
  };
}

export async function fetchWorkspaceForOrgAgent(args: {
  admin: SupabaseAdminClient;
  workspaceId: string;
}): Promise<OrgAgentWorkspaceData> {
  const { data, error } = await (
    args.admin.from("company_workspace" as any) as any
  )
    .select(
      "company_workspace_id, company_db_id, company_name, brief, company_description, pitch, request, logo_url, homepage_url, career_url, linkedin_url, updated_at"
    )
    .eq("company_workspace_id", args.workspaceId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new OrgHttpError(404, "Workspace not found");
  const row = data as {
    brief: string | null;
    career_url: string | null;
    company_description: string | null;
    company_db_id: number | null;
    company_name: string;
    company_workspace_id: string;
    logo_url: string | null;
    homepage_url: string | null;
    linkedin_url: string | null;
    pitch: string | null;
    request: string | null;
    updated_at: string;
  };
  return {
    brief: row.brief ?? null,
    careerUrl: row.career_url ?? null,
    companyDescription: row.company_description ?? null,
    companyDbId: row.company_db_id ?? null,
    companyName: row.company_name,
    homepageUrl: row.homepage_url ?? null,
    linkedinUrl: row.linkedin_url ?? null,
    logoUrl: row.logo_url ?? null,
    pitch: row.pitch ?? null,
    request: row.request ?? null,
    updatedAt: row.updated_at,
    workspaceId: row.company_workspace_id,
  };
}

export async function updateOrgAgentAssistantMessageMetadata(args: {
  actionId?: string | null;
  messageId: number;
  metadata: OrgAgentMessageMetadata;
  user: User;
  workspaceId: string;
}) {
  const admin = getSupabaseAdmin();
  const workspaceId = normalizeText(args.workspaceId);
  if (!workspaceId || !args.messageId) {
    throw new OrgHttpError(400, "Missing required fields");
  }

  const { data: row, error: rowError } = await (
    admin.from("company_messages" as any) as any
  )
    .select("id, company_workspace_id, conversation_id")
    .eq("id", args.messageId)
    .eq("company_workspace_id", workspaceId)
    .maybeSingle();

  if (rowError) throw rowError;
  if (!row) throw new OrgHttpError(404, "Message not found");
  await assertOrgWorkspacePermission({
    admin,
    permission: "manage_candidates",
    user: args.user,
    workspaceId,
  });

  const conversation = await (admin.from("company_conversations" as any) as any)
    .select("role_id, team_id, team_scope").eq("id", row.conversation_id).eq("company_workspace_id", workspaceId).maybeSingle();
  if (conversation.error) throw conversation.error;
  if (!conversation.data) throw new OrgHttpError(404, "Message not found");
  if (conversation.data.role_id) {
    await assertOrgRoleAccess({ admin, user: args.user, workspaceId, roleId: conversation.data.role_id });
  } else {
    const access = await readOrgRoleAccess({ admin, user: args.user, workspaceId });
    if (access.scope === "team" && (!access.teamIds.length || JSON.stringify(orgGeneralConversationTeamScope(access)) !== JSON.stringify(conversation.data.team_scope ?? [])))
      throw new OrgHttpError(404, "Message not found");
  }

  const { error } = await (admin.from("company_messages" as any) as any)
    .update({ metadata: args.metadata as Json })
    .eq("id", args.messageId)
    .eq("company_workspace_id", workspaceId);

  if (error) throw error;
}
