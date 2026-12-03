import { createSlackTaskProgress } from "@/lib/org/slackTaskProgress";
import type { User } from "@supabase/supabase-js";
import { readOrgRoleAccess, assertOrgTeamRoleAccess } from "@/lib/org/teamAccess";
import { createHash } from "crypto";
import {
  billingActionNoticeSlack,
  readBillingActionNotice,
} from "@/lib/org/billing/notice";
import { getOrgWorkspaceLocale } from "@/lib/org/workspaceLocale.server";
import { NextRequest, NextResponse } from "next/server";
import {
  requireInternalWorkerSecret,
  toInternalApiErrorResponse,
} from "@/lib/internalApi";
import { runOrgAgentChat } from "@/lib/org/agent/chat";
import { hasPendingOrgAgentUpdateProposal } from "@/lib/org/agent/proposals";
import { runOrgRoleCreationChat } from "@/lib/org/agent/roleCreationChat";
import { confirmRoleCreationChoice } from "@/lib/org/agent/roleCreationConfirmation";
import {
  appendMissingInProgressSlackRoleLinks,
  resolveDraftRoleCreationForSlackThread,
} from "@/lib/org/agent/slackRoleCreation";
import {
  findOrgAgentSlackUserMessage,
  toOrgAgentMessage,
  type OrgAgentMessageRow,
} from "@/lib/org/agent/store";
import {
  formatOrgAgentSlackToolTrace,
  shouldShowLocalSlackToolTrace,
  type OrgAgentToolDebugEvent,
} from "@/lib/org/agent/toolDebug";
import type { OrgAgentMessageMetadata } from "@/lib/org/agent/types";
import type { ChatAttachmentPayload } from "@/types/chat";
import { renderOrgAgentCompanyInfoSlackLink } from "@/lib/org/agent/companyInfoMarker";
import {
  summarizeLlmDebugCalls,
  type LlmDebugSummary,
} from "@/lib/llm/debugUsage";
import {
  decryptHarperSlackToken,
  slackApi,
  isHarperSlackAudienceAllowed,
  getHarperSlackFileInfo,
  postHarperSlackMessage,
  setHarperSlackThreadStatus,
  syncHarperSlackThreadContext,
} from "@/lib/org/slackHarper";
import {
  buildHarperSlackFileLlmMessage,
  extractHarperSlackFileAttachments,
  mergeHarperSlackFiles,
  needsHarperSlackFileInfo,
  parseQueuedHarperSlackFiles,
  type HarperSlackFile,
} from "@/lib/org/slackFiles";
import {
  getSlackOrgAgentModel,
  ORG_AGENT_SOL_MODEL,
  type OrgAgentModelId,
} from "@/lib/org/agent/modelConfig";
import {
  buildHarperSlackChoiceBlocks,
  parseHarperSlackChoiceMarkers,
} from "@/lib/org/slackChoiceButtons";
import {
  decideHarperSlackThreadReply,
  type SlackReplyRoutingMessage,
} from "@/lib/org/slackReplyRouter";
import {
  postHarperSlackAccessDenied,
  resolveHarperSlackWorkspaceAccess,
} from "@/lib/org/slackMemberAccess";
import {
  renderSlackOrgLinks,
  buildSlackWorkspacePageUrl,
} from "@/lib/org/slackTalentLinks";
import { loadSlackOrgLinkTargets } from "@/lib/org/slackOrgLinkTargets.server";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { getPublicSiteUrlFromRequest } from "@/lib/siteUrl";
import {
  withCompanyTurnUsage,
  type CompanyTurnUsageTarget,
} from "@/lib/org/agent/runRecords.server";
import { COMPANY_TALENT_REQUEST_TRACKED_STATUSES } from "@/lib/companyTalentRequests/server";
import { convertMarkdownLinksToSlackMrkdwn } from "@/lib/org/slackMessages";
import { getOrgAgentContactDraftReferences } from "@/lib/org/agent/toolState";

export const maxDuration = 300;
export const runtime = "nodejs";

const clean = (value: unknown) => String(value ?? "").trim();

function stableSlackClientMessageId(seed: string) {
  const digest = createHash("sha256").update(seed).digest("hex").slice(0, 32);
  const chars = digest.split("");
  chars[12] = "4";
  chars[16] = "8";
  const value = chars.join("");
  return [
    value.slice(0, 8),
    value.slice(8, 12),
    value.slice(12, 16),
    value.slice(16, 20),
    value.slice(20, 32),
  ].join("-");
}

function object(value: unknown): Record<string, any> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

async function hasActiveCandidateWorkflowInSlackThread(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  slackThreadId: string;
  workspaceId: string;
}) {
  const { data: messages, error: messageError } = await (
    args.admin.from("company_messages" as any) as any
  )
    .select("metadata")
    .eq("company_workspace_id", args.workspaceId)
    .eq("message_type", "slack")
    .eq("role", "assistant")
    .eq("slack_thread_id", args.slackThreadId)
    .order("id", { ascending: false })
    .limit(25);
  if (messageError) throw messageError;

  const metadataRows = (messages ?? []).map((message: any) =>
    object(message.metadata)
  );
  // Slack-only bot posts mirrored by thread sync (e.g. the progress stream) are not Harper's answer.
  const latestConfirmations = metadataRows.find(
    (metadata: Record<string, any>) => metadata.source !== "slack_thread_sync"
  )?.candidateConnectionConfirmations;
  if (Array.isArray(latestConfirmations) && latestConfirmations.length > 0) {
    return true;
  }

  const contactIds = Array.from(
    new Set(
      metadataRows
        .flatMap((metadata: Record<string, any>) =>
          getOrgAgentContactDraftReferences(metadata).map((ref) =>
            clean(ref.contactId)
          )
        )
        .filter(Boolean)
    )
  );
  if (contactIds.length === 0) return false;

  const { data: activeContacts, error: activeContactError } = await (
    args.admin.from("company_talent_requests" as any) as any
  )
    .select("id")
    .eq("company_workspace_id", args.workspaceId)
    .in("id", contactIds)
    .in("workflow_status", [...COMPANY_TALENT_REQUEST_TRACKED_STATUSES])
    .limit(1);
  if (activeContactError) throw activeContactError;
  return Boolean(activeContacts?.length);
}

type SlackTurnPhase = "all" | "respond" | "route";
export type ProcessSlackTurnArgs = {
  jobId: string;
  phase?: SlackTurnPhase;
  publicSiteUrl?: string;
  verbose?: boolean;
};
const SLACK_JOB_CANCELLATION_POLL_MS = 500;
const SLACK_JOB_SUPERSEDED_REASON = "superseded_by_new_thread_message";
const SLACK_TURN_TIME_BUDGET_MS = 270_000;

class SlackReplyJobSupersededError extends Error {
  constructor() {
    super("Slack reply job was superseded by a newer thread message");
    this.name = "SlackReplyJobSupersededError";
  }
}

function elapsedSeconds(startedAt: number) {
  return Math.round(performance.now() - startedAt) / 1_000;
}

function verboseLlmUsagePayload(
  verbose: boolean,
  llmUsage: LlmDebugSummary | null
) {
  return verbose && llmUsage ? { llmUsage } : {};
}

type RecoveredSlackReply = {
  responseMessageId: number;
  responseProposalId: string | null;
  responseText: string;
  slackResponseTs: string | null;
  userMessageId: number;
};

function supersededSlackTurnResponse(startedAt: number) {
  return NextResponse.json({
    ok: true,
    outcome: "superseded",
    phase: "cancelled",
    elapsedSeconds: elapsedSeconds(startedAt),
  });
}

async function assertSlackReplyJobCurrent(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  jobId: string;
}) {
  const { data, error } = await (
    args.admin.from("slack_reply_jobs" as any) as any
  )
    .select("last_error, status")
    .eq("id", args.jobId)
    .single();
  if (error) throw error;
  if (
    clean(data.status) === "ignored" &&
    clean(data.last_error) === SLACK_JOB_SUPERSEDED_REASON
  ) {
    throw new SlackReplyJobSupersededError();
  }
}

function watchSlackReplyJob(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  jobId: string;
}) {
  const controller = new AbortController();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const poll = async () => {
    if (stopped || controller.signal.aborted) return;
    try {
      const { data, error } = await (
        args.admin.from("slack_reply_jobs" as any) as any
      )
        .select("last_error, status")
        .eq("id", args.jobId)
        .single();
      if (error) throw error;
      if (stopped) return;
      if (
        clean(data.status) === "ignored" &&
        clean(data.last_error) === SLACK_JOB_SUPERSEDED_REASON
      ) {
        controller.abort(new SlackReplyJobSupersededError());
        return;
      }
    } catch (error) {
      console.warn("[org-agent/slack-turn:cancellation-watch]", error);
    }
    if (!stopped && !controller.signal.aborted) {
      timer = setTimeout(poll, SLACK_JOB_CANCELLATION_POLL_MS);
    }
  };

  timer = setTimeout(poll, SLACK_JOB_CANCELLATION_POLL_MS);
  return {
    signal: controller.signal,
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

async function markSlackReplyJobIgnored(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  jobId: string;
  lastError?: string | null;
}) {
  const now = new Date().toISOString();
  const { data, error } = await (
    args.admin.from("slack_reply_jobs" as any) as any
  )
    .update({
      completed_at: now,
      last_error: args.lastError ?? null,
      locked_at: null,
      locked_by: null,
      status: "ignored",
      updated_at: now,
    })
    .eq("id", args.jobId)
    .in("status", ["queued", "processing", "retry"])
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    await assertSlackReplyJobCurrent(args);
    throw new Error("Slack reply job is no longer active");
  }
}

async function discardSupersededSlackReply(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  jobId: string;
}) {
  const { data: job, error: jobError } = await (
    args.admin.from("slack_reply_jobs" as any) as any
  )
    .select("last_error, status, slack_response_ts")
    .eq("id", args.jobId)
    .maybeSingle();
  if (jobError) throw jobError;
  if (
    !job ||
    clean(job.status) !== "ignored" ||
    clean(job.last_error) !== SLACK_JOB_SUPERSEDED_REASON ||
    job.slack_response_ts
  ) {
    return;
  }

  const { data: messages, error: messagesError } = await (
    args.admin.from("company_messages" as any) as any
  )
    .select("id, conversation_id")
    .eq("role", "assistant")
    .eq("message_type", "slack")
    .is("slack_message_ts", null)
    .contains("metadata", { slackReplyJobId: args.jobId });
  if (messagesError) throw messagesError;

  const { error: clearJobError } = await (
    args.admin.from("slack_reply_jobs" as any) as any
  )
    .update({
      response_message_id: null,
      response_proposal_id: null,
      response_text: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", args.jobId)
    .eq("status", "ignored")
    .eq("last_error", SLACK_JOB_SUPERSEDED_REASON)
    .is("slack_response_ts", null);
  if (clearJobError) throw clearJobError;

  const { error: proposalError } = await (
    args.admin.from("company_agent_update_proposals" as any) as any
  )
    .delete()
    .eq("status", "draft")
    .contains("message_metadata", { slackReplyJobId: args.jobId });
  if (proposalError) throw proposalError;

  const staleMessages = (messages ?? []) as Array<{
    conversation_id: string;
    id: number;
  }>;
  if (staleMessages.length === 0) return;
  const { error: deleteError } = await (
    args.admin.from("company_messages" as any) as any
  )
    .delete()
    .in(
      "id",
      staleMessages.map((message) => message.id)
    );
  if (deleteError) throw deleteError;

  for (const conversationId of new Set(
    staleMessages.map((message) => message.conversation_id)
  )) {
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

async function loadSlackReplyRoutingMessages(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  messageTs: string;
  prompt: string;
  slackThreadId: string;
  slackUserId: string | null;
}) {
  const { data, error } = await (
    args.admin.from("company_messages" as any) as any
  )
    .select("content, role, slack_message_ts, slack_user_id")
    .eq("slack_thread_id", args.slackThreadId)
    .eq("message_type", "slack")
    .lte("slack_message_ts", args.messageTs)
    .order("slack_message_ts", { ascending: false })
    .limit(10);
  if (error) throw error;

  const rows = (
    (data ?? []) as Array<{
      content: string;
      role: string;
      slack_message_ts: string | null;
      slack_user_id: string | null;
    }>
  ).reverse();
  const messages: SlackReplyRoutingMessage[] = rows.map((row) => ({
    content: clean(row.content),
    role: row.role === "assistant" ? "assistant" : "user",
    slackUserId: clean(row.slack_user_id) || null,
  }));
  if (!rows.some((row) => clean(row.slack_message_ts) === args.messageTs)) {
    messages.push({
      content: args.prompt,
      role: "user",
      slackUserId: args.slackUserId,
    });
  }
  return messages.slice(-10);
}

async function recoverPersistedSlackReply(args: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  jobId: string;
  messageTs: string;
  slackThreadId: string;
  workspaceId: string;
}): Promise<RecoveredSlackReply | null> {
  const [proposalResult, assistantResult, userResult] = await Promise.all([
    (args.admin.from("company_agent_update_proposals" as any) as any)
      .select(
        "id, presentation_text, created_by_user_message_id, presented_message_id, status"
      )
      .eq("workspace_id", args.workspaceId)
      .eq("slack_thread_id", args.slackThreadId)
      .in("status", ["draft", "pending"])
      .contains("message_metadata", { slackReplyJobId: args.jobId })
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    (args.admin.from("company_messages" as any) as any)
      .select("id, content, metadata, slack_message_ts")
      .eq("company_workspace_id", args.workspaceId)
      .eq("slack_thread_id", args.slackThreadId)
      .eq("message_type", "slack")
      .eq("role", "assistant")
      .contains("metadata", { slackReplyJobId: args.jobId })
      .order("id", { ascending: false })
      .limit(5),
    (args.admin.from("company_messages" as any) as any)
      .select("id")
      .eq("company_workspace_id", args.workspaceId)
      .eq("slack_thread_id", args.slackThreadId)
      .eq("slack_message_ts", args.messageTs)
      .eq("message_type", "slack")
      .eq("role", "user")
      .limit(1)
      .maybeSingle(),
  ]);

  if (proposalResult.error) throw proposalResult.error;
  if (assistantResult.error) throw assistantResult.error;
  if (userResult.error) throw userResult.error;

  const proposal = proposalResult.data as {
    created_by_user_message_id: number | null;
    id: string;
    presentation_text: string | null;
    presented_message_id: number | null;
    status: string;
  } | null;
  const proposalText = clean(proposal?.presentation_text);
  const proposalUserMessageId = Number(
    proposal?.created_by_user_message_id || 0
  );
  if (proposal && proposalText && proposalUserMessageId) {
    const proposalMessage = (assistantResult.data ?? []).find(
      (message: any) =>
        Number(message.id) === Number(proposal.presented_message_id)
    ) as {
      id: number;
      slack_message_ts: string | null;
    } | null;
    return {
      responseMessageId: Number(proposal.presented_message_id || 0),
      responseProposalId: proposal.id,
      responseText: proposalText,
      slackResponseTs:
        proposal.status === "pending" &&
        Number(proposal.presented_message_id || 0) ===
          Number(proposalMessage?.id || 0)
          ? clean(proposalMessage?.slack_message_ts) || null
          : null,
      userMessageId: proposalUserMessageId,
    };
  }

  const assistant =
    (
      (assistantResult.data ?? []) as Array<{
        content: string;
        id: number;
        metadata: Record<string, unknown> | null;
        slack_message_ts: string | null;
      }>
    ).find((message) => {
      const metadata = object(message.metadata);
      const agentTurn = object(metadata.agentTurn);
      return !clean(agentTurn.phase) || clean(agentTurn.phase) === "terminal";
    }) ?? null;
  const userMessageId = Number(userResult.data?.id || 0);
  const assistantText = clean(assistant?.content);
  if (assistant && assistantText && userMessageId) {
    return {
      responseMessageId: Number(assistant.id),
      responseProposalId: null,
      responseText: assistantText,
      slackResponseTs: clean(assistant.slack_message_ts) || null,
      userMessageId,
    };
  }
  return null;
}

/** One Slack turn; its model calls are saved as slack_turn usage (company_agent_usage_v1). */
export async function processSlackTurn(args: ProcessSlackTurnArgs) {
  const usage: CompanyTurnUsageTarget = { kind: "slack_turn", sourceId: clean(args.jobId) };
  return withCompanyTurnUsage(usage, () => runSlackTurn(args, usage));
}

async function runSlackTurn(args: ProcessSlackTurnArgs, usage: CompanyTurnUsageTarget) {
  const requestStartedAt = performance.now();
  const toolCalls: OrgAgentToolDebugEvent[] = [];
  let llmUsage: LlmDebugSummary | null = null;
  const verbose = args.verbose === true;
  const publicSiteUrl = clean(args.publicSiteUrl) || "https://matchharper.com";
  let pendingSlackStatus: {
    channelId: string;
    threadTs: string;
    token: string;
  } | null = null;
  const pendingSlackProgressDelivery: {
    current: Promise<boolean> | null;
  } = { current: null };
  let slackTurnSignal: AbortSignal | null = null;
  let slackTurnTimeBudgetExpired = false;
  const slackTurnTimeBudget = AbortSignal.timeout(SLACK_TURN_TIME_BUDGET_MS);
  slackTurnTimeBudget.addEventListener("abort", () => {
    slackTurnTimeBudgetExpired = true;
  });
  let stopSlackJobWatch: (() => void) | null = null;
  let activeAdmin: ReturnType<typeof getSupabaseAdmin> | null = null;
  let activeJobId = "";
  let taskProgress: ReturnType<typeof createSlackTaskProgress> | null = null;
  let taskProgressSucceeded = false;
  let taskProgressFailed = false;
  let taskProgressSuperseded = false;

  try {
    const jobId = clean(args.jobId);
    const phase = (clean(args.phase) || "all") as SlackTurnPhase;
    if (!jobId)
      return NextResponse.json({ error: "jobId is required" }, { status: 400 });
    if (phase !== "all" && phase !== "route" && phase !== "respond") {
      return NextResponse.json(
        { error: "phase must be all, route, or respond" },
        { status: 400 }
      );
    }

    const admin = getSupabaseAdmin();
    activeAdmin = admin;
    const { data: job, error: jobError } = await (
      admin.from("slack_reply_jobs" as any) as any
    )
      .select("*")
      .eq("id", jobId)
      .single();
    if (jobError) throw jobError;
    activeJobId = clean(job.id);
    if (
      job.status === "ignored" &&
      clean(job.last_error) === SLACK_JOB_SUPERSEDED_REASON
    ) {
      await discardSupersededSlackReply({ admin, jobId: job.id });
      return supersededSlackTurnResponse(requestStartedAt);
    }
    if (job.status === "completed") {
      if (phase === "route") {
        return NextResponse.json({
          ok: true,
          outcome: "respond",
          phase: "routing",
          routingDecision: "respond",
          routingElapsedSeconds: elapsedSeconds(requestStartedAt),
          routingMode: "completed_job",
        });
      }
      if (phase === "respond") {
        return NextResponse.json({
          duplicate: true,
          ok: true,
          outcome: "completed",
          phase: "reply",
          replyElapsedSeconds: elapsedSeconds(requestStartedAt),
          ...(verbose && { toolCalls }),
        });
      }
      return NextResponse.json({ duplicate: true, ok: true });
    }
    if (job.status === "ignored") {
      if (phase === "route") {
        return NextResponse.json({
          ok: true,
          outcome: "ignored",
          phase: "routing",
          routingDecision: "ignore",
          routingElapsedSeconds: elapsedSeconds(requestStartedAt),
          routingMode: "completed_job",
        });
      }
      if (phase === "respond") {
        return NextResponse.json({
          duplicate: true,
          ok: true,
          outcome: "ignored",
          phase: "reply",
          replyElapsedSeconds: elapsedSeconds(requestStartedAt),
          ...(verbose && { toolCalls }),
        });
      }
      return NextResponse.json({ duplicate: true, ok: true });
    }

    const jobWatch = watchSlackReplyJob({ admin, jobId: job.id });
    slackTurnSignal = AbortSignal.any([jobWatch.signal, slackTurnTimeBudget]);
    stopSlackJobWatch = jobWatch.stop;

    const { data: thread, error: threadError } = await (
      admin.from("company_slack_threads" as any) as any
    )
      .select("*")
      .eq("id", job.thread_id)
      .single();
    if (threadError) throw threadError;

    const { data: channel, error: channelError } = await (
      admin.from("company_slack_channels" as any) as any
    )
      .select("*")
      .eq("id", thread.channel_id)
      .eq("is_enabled", true)
      .single();
    if (channelError) throw channelError;
    usage.workspaceId = channel.company_workspace_id;
    usage.roleId = clean(thread.role_id) || null;

    // Both read from the channel's workspace and thread, not from each other.
    const draftRoleCreationPromise = resolveDraftRoleCreationForSlackThread({
      admin,
      slackThreadId: thread.id,
      workspaceId: channel.company_workspace_id,
    });
    draftRoleCreationPromise.catch(() => undefined);
    const { data: integration, error: integrationError } = await (
      admin.from("company_slack_integrations" as any) as any
    )
      .select("*")
      .eq("company_workspace_id", channel.company_workspace_id)
      .eq("status", "active")
      .single();
    if (integrationError) throw integrationError;

    const channelId = clean(channel.slack_channel_id);
    const messageTs = clean(job.slack_message_ts);
    const prompt = clean(job.prompt);
    const batchedPrompt = clean(job.batched_prompt) || prompt;
    const isButtonChoice = clean(job.trigger_kind) === "button_choice";
    let isRoleCreationBootstrap = clean(job.slack_event_id).startsWith(
      "role_creation_bootstrap:"
    );
    let roleCreationBootstrapMessageMetadata: Record<string, unknown> | null =
      null;
    const slackUserId = clean(job.slack_user_id) || null;
    const teamId = clean(integration.slack_team_id);
    const threadTs = clean(thread.slack_thread_ts);
    const token = decryptHarperSlackToken(integration.bot_token_ciphertext);
    if (
      !channelId ||
      !messageTs ||
      !prompt ||
      !slackUserId ||
      !teamId ||
      !threadTs
    )
      throw new Error("Slack reply job payload is invalid");
    const draftRoleCreation = await draftRoleCreationPromise;

    if (draftRoleCreation) {
      let bootstrapMessageQuery = (admin.from("company_messages" as any) as any)
        .select("content, metadata")
        .eq("company_workspace_id", channel.company_workspace_id)
        .eq("message_type", "slack")
        .eq("role", "user")
        .eq("slack_thread_id", thread.id);
      if (isRoleCreationBootstrap) {
        bootstrapMessageQuery = bootstrapMessageQuery.eq(
          "slack_message_ts",
          messageTs
        );
      } else if (batchedPrompt !== prompt) {
        bootstrapMessageQuery = bootstrapMessageQuery
          .contains("metadata", {
            slackRoleCreationBootstrap: { isCurrent: true },
          })
          .order("id", { ascending: false })
          .limit(1);
      } else {
        bootstrapMessageQuery = null;
      }
      if (bootstrapMessageQuery) {
        const { data: bootstrapMessage, error: bootstrapMessageError } =
          await bootstrapMessageQuery.maybeSingle();
        if (bootstrapMessageError) throw bootstrapMessageError;
        const bootstrapMetadata = object(bootstrapMessage?.metadata);
        const bootstrapMarker = object(
          bootstrapMetadata.slackRoleCreationBootstrap
        );
        const bootstrapContent = clean(bootstrapMessage?.content);
        const isCoalescedBootstrap =
          !isRoleCreationBootstrap &&
          bootstrapMarker.isCurrent === true &&
          Boolean(bootstrapContent) &&
          (batchedPrompt === bootstrapContent ||
            batchedPrompt.startsWith(`${bootstrapContent}\n\n`));
        if (isRoleCreationBootstrap || isCoalescedBootstrap) {
          isRoleCreationBootstrap = true;
          roleCreationBootstrapMessageMetadata = bootstrapMetadata;
        }
      }
    }

    const responseStatus = draftRoleCreation
      ? "역할 정보를 정리 중입니다…"
      : "답변 작성 중";
    const isRoutingThreadReply =
      clean(job.trigger_kind) === "thread_reply" &&
      phase !== "respond" && !draftRoleCreation;
    const shouldPrimeSlackStatus =
      !clean(job.response_text) &&
      !Number(job.response_message_id || 0) &&
      !clean(job.response_proposal_id) &&
      !clean(job.slack_response_ts);
    // The loading status and the caller's access are independent Slack/DB reads.
    // The status is recorded even when the access read fails, so the error path clears it.
    const initialStatus = shouldPrimeSlackStatus
      ? setHarperSlackThreadStatus({
          channelId,
          status: isRoutingThreadReply ? "메시지 확인 중" : responseStatus,
          threadTs,
          token,
        }).then(
          () => true,
          (error) => {
            // A loading-state failure must not block the company-side LLM reply.
            console.warn("[org-agent/slack-turn:set-initial-status]", error);
            return false;
          }
        )
      : Promise.resolve(false);
    let slackAccess: Awaited<ReturnType<typeof resolveHarperSlackWorkspaceAccess>>;
    try {
      slackAccess = await resolveHarperSlackWorkspaceAccess({
        slackUserId,
        token,
        workspaceId: channel.company_workspace_id,
      });
    } finally {
      if (await initialStatus) pendingSlackStatus = { channelId, threadTs, token };
    }
    if (!slackAccess.allowed || !slackAccess.member.canManageCandidates) {
      if (pendingSlackStatus) {
        await setHarperSlackThreadStatus({
          ...pendingSlackStatus,
          status: "",
        }).catch((statusError) =>
          console.warn(
            "[org-agent/slack-turn:clear-access-denied-status]",
            statusError
          )
        );
        pendingSlackStatus = null;
      }
      const denialReason = slackAccess.allowed
        ? "insufficient_role"
        : slackAccess.reason;
      try {
        await postHarperSlackAccessDenied({
          access: slackAccess,
          channelId,
          reason: denialReason,
          slackUserId,
          token,
          workspaceId: channel.company_workspace_id,
        });
      } catch (error) {
        // Authorization remains fail-closed even if Slack cannot deliver the
        // best-effort private explanation.
        console.warn("[org-agent/slack-turn:access-denied-message]", error);
      }
      await markSlackReplyJobIgnored({
        admin,
        jobId: job.id,
        lastError: `slack_access_denied:${denialReason}`,
      });
      if (phase === "respond") {
        return NextResponse.json({
          accessDenied: true,
          ok: true,
          outcome: "completed",
          phase: "reply",
          replyElapsedSeconds: elapsedSeconds(requestStartedAt),
        });
      }
      return NextResponse.json({
        accessDenied: true,
        ignored: true,
        ok: true,
        outcome: "ignored",
        phase: "routing",
        routingDecision: "ignore",
        routingElapsedSeconds: elapsedSeconds(requestStartedAt),
        routingMode: "workspace_membership",
      });
    }

    const actorAccount = await admin.auth.admin.getUserById(slackAccess.member.companyUserId!);
    if (actorAccount.error || !actorAccount.data.user) throw actorAccount.error || new Error("Slack caller account not found");
    const scopedRoleId = clean(thread.role_id) || clean(draftRoleCreation?.roleId) || null;
    let roleAllowed = true;
    const [access] = await Promise.all([
      readOrgRoleAccess({ admin, user: actorAccount.data.user, workspaceId: channel.company_workspace_id }),
      scopedRoleId
        ? assertOrgTeamRoleAccess({ admin, user: actorAccount.data.user, workspaceId: channel.company_workspace_id, roleId: scopedRoleId })
            .catch((error) => { if ((error as { status?: number }).status === 404) roleAllowed = false; else throw error; })
        : Promise.resolve(),
    ]);
    const audienceAllowed = access.scope !== "team" || Boolean(access.teamId);
    if (!roleAllowed || !audienceAllowed || !await isHarperSlackAudienceAllowed({ workspaceId: channel.company_workspace_id, channelId, roleId: scopedRoleId, accessTeamId: access.scope === "team" ? access.teamId : null })) {
      if (pendingSlackStatus) {
        await setHarperSlackThreadStatus({ ...pendingSlackStatus, status: "" }).catch(error => console.warn("[org-agent/slack-turn:clear-team-denied-status]", error));
        pendingSlackStatus = null;
      }
      await slackApi(token, "chat.postEphemeral", { channel: channelId, user: slackUserId,
        text: slackAccess.member.locale === "en"
          ? "I could not verify this channel's Role access, so I have not shared Role information here. Please continue in your Harper company workspace."
          : "이 채널 팀원이 볼 수 있는 역할을 확인할 수 없어 역할 정보를 공유하지 않았어요. Harper 회사 페이지에서 이어가 주세요." })
        .catch(error => console.warn("[org-agent/slack-turn:team-denied-message]", error));
      await markSlackReplyJobIgnored({ admin, jobId: job.id, lastError: "slack_team_audience_denied" });
      return NextResponse.json({ ok: true, outcome: "ignored", accessDenied: true });
    }
    // A reply while a role start question is open goes to the role chat,
    // which applies it as the answer only when it answers the question
    // (answer_role_start_question); other messages are handled as usual.
    let roleLinkUser: User | null = actorAccount.data.user;
    let responseText = clean(job.response_text);
    let responseMessageId = Number(job.response_message_id || 0);
    let responseProposalId = clean(job.response_proposal_id) || null;
    const recovered = await recoverPersistedSlackReply({
      admin,
      jobId: job.id,
      messageTs,
      slackThreadId: thread.id,
      workspaceId: channel.company_workspace_id,
    });
    let slackResponseTs =
      clean(job.slack_response_ts) || recovered?.slackResponseTs || null;

    if (phase !== "respond") {
      let routingDecision: "ignore" | "respond" = "respond";
      let routingMode = "mention_bypass";
      const hasPersistedResponse = Boolean(
        responseText && (responseMessageId || responseProposalId)
      );
      if (recovered || hasPersistedResponse) {
        routingMode = "persisted_response";
      } else if (draftRoleCreation) {
        routingMode = "role_creation_thread_bypass";
      } else if (clean(job.trigger_kind) === "thread_reply") {
        const activeCandidateWorkflow =
          await hasActiveCandidateWorkflowInSlackThread({
            admin,
            slackThreadId: thread.id,
            workspaceId: channel.company_workspace_id,
          });
        if (activeCandidateWorkflow) {
          routingMode = "candidate_workflow_bypass";
        } else if (
          await hasPendingOrgAgentUpdateProposal({
            admin,
            scopeKey: `slack:${thread.id}`,
            workspaceId: channel.company_workspace_id,
          })
        ) {
          routingMode = "pending_update_proposal_bypass";
        } else {
          const routingMessages = await loadSlackReplyRoutingMessages({
            admin,
            messageTs,
            prompt,
            slackThreadId: thread.id,
            slackUserId,
          });
          routingDecision = await decideHarperSlackThreadReply(
            routingMessages,
            {
              onDebugCall: verbose
                ? (call) => {
                    llmUsage = summarizeLlmDebugCalls([call]);
                    console.info("[org-agent/slack-turn:llm]", {
                      jobId: job.id,
                      ...llmUsage,
                    });
                  }
                : undefined,
              signal: slackTurnSignal,
            }
          );
          routingMode = "model";
        }
      }
      slackTurnSignal.throwIfAborted();
      await assertSlackReplyJobCurrent({ admin, jobId: job.id });

      const routingElapsedSeconds = elapsedSeconds(requestStartedAt);
      if (routingDecision !== "respond") {
        if (pendingSlackStatus) {
          await setHarperSlackThreadStatus({
            ...pendingSlackStatus,
            status: "",
          }).catch((statusError) =>
            console.warn(
              "[org-agent/slack-turn:clear-routing-status]",
              statusError
            )
          );
          pendingSlackStatus = null;
        }
        await markSlackReplyJobIgnored({ admin, jobId: job.id });
        return NextResponse.json({
          ignored: true,
          ok: true,
          outcome: "ignored",
          phase: "routing",
          routingDecision,
          routingElapsedSeconds,
          routingMode,
          ...verboseLlmUsagePayload(verbose, llmUsage),
        });
      }
      if (isRoutingThreadReply && pendingSlackStatus) {
        await setHarperSlackThreadStatus({
          ...pendingSlackStatus,
          status: responseStatus,
        }).catch((error) =>
          console.warn("[org-agent/slack-turn:set-responding-status]", error)
        );
      }
      if (phase === "route") {
        return NextResponse.json({
          ok: true,
          outcome: "respond",
          phase: "routing",
          routingDecision,
          routingElapsedSeconds,
          routingMode,
          ...verboseLlmUsagePayload(verbose, llmUsage),
        });
      }
    }

    if (!responseText || (!responseMessageId && !responseProposalId)) {
      let userMessageId = Number(job.user_message_id || 0);
      if (recovered) {
        responseText = recovered.responseText;
        responseMessageId = recovered.responseMessageId;
        responseProposalId = recovered.responseProposalId;
        userMessageId = recovered.userMessageId;
      } else {
        // The loading status is shown while the thread syncs; it never blocks the reply.
        const loadingStatus = pendingSlackStatus
          ? Promise.resolve(false)
          : setHarperSlackThreadStatus({
              channelId,
              status: responseStatus,
              threadTs,
              token,
            }).then(
              () => true,
              (error) => {
                // A loading-state failure must not block the company-side LLM reply.
                console.warn("[org-agent/slack-turn:set-status]", error);
                return false;
              }
            );

        // The caller's account was read above for the access checks.
        const actorUserId = slackAccess.member.companyUserId!;
        const authData = actorAccount.data;
        roleLinkUser = authData.user;

        let slackUserName: string | null = null;
        let historyTruncated = false;
        let bootstrapAttachments: ChatAttachmentPayload[] = [];
        let bootstrapFileErrors: string[] = [];
        let bootstrapMarkerMetadata:
          | NonNullable<OrgAgentMessageMetadata["slackRoleCreationBootstrap"]>
          | undefined;
        let isSyntheticBootstrapMessage = false;
        if (isRoleCreationBootstrap && draftRoleCreation) {
          const bootstrapMetadata = object(
            roleCreationBootstrapMessageMetadata
          );
          const bootstrapMarker = object(
            bootstrapMetadata.slackRoleCreationBootstrap
          );
          isSyntheticBootstrapMessage = bootstrapMarker.isCurrent === true;
          if (isSyntheticBootstrapMessage) {
            const sourceMessageId = Number(bootstrapMarker.sourceMessageId);
            const contextMessageCount = Number(
              bootstrapMarker.contextMessageCount
            );
            if (
              Number.isSafeInteger(sourceMessageId) &&
              sourceMessageId > 0 &&
              Number.isSafeInteger(contextMessageCount) &&
              contextMessageCount > 0 &&
              clean(bootstrapMarker.sourceKey) &&
              clean(bootstrapMarker.sourceSlackThreadId)
            ) {
              bootstrapMarkerMetadata = {
                contextMessageCount,
                isCurrent: true,
                sourceKey: clean(bootstrapMarker.sourceKey),
                sourceMessageId,
                sourceSlackThreadId: clean(bootstrapMarker.sourceSlackThreadId),
              };
            }
            bootstrapAttachments = Array.isArray(
              bootstrapMetadata.roleCreationAttachments
            )
              ? (bootstrapMetadata.roleCreationAttachments as ChatAttachmentPayload[])
              : [];
            bootstrapFileErrors = Array.isArray(
              bootstrapMetadata.slackFileErrors
            )
              ? bootstrapMetadata.slackFileErrors
                  .map(clean)
                  .filter(Boolean)
                  .slice(0, 10)
              : [];
          }
        }
        let pendingUserFiles: HarperSlackFile[] = parseQueuedHarperSlackFiles(
          job.batched_slack_files ?? job.slack_files
        );
        try {
          const synced = await syncHarperSlackThreadContext({
            botUserId: clean(integration.slack_bot_user_id),
            channelId,
            currentMessageTs: messageTs,
            currentSlackUserId: slackUserId,
            roleId: draftRoleCreation?.roleId || clean(thread.role_id) || null,
            scopes: integration.scopes,
            threadId: thread.id,
            threadTs,
            token,
            workspaceId: channel.company_workspace_id,
          });
          slackUserName = synced.currentSlackUserName;
          historyTruncated = synced.historyTruncated;
          pendingUserFiles.push(...synced.pendingUserFiles);
        } catch (error) {
          // A Slack history/rate-limit failure should not make the mention
          // unusable. Stored Events API messages remain available as context.
          console.warn("[org-agent/slack-turn:thread-sync]", error);
        }
        if (await loadingStatus) pendingSlackStatus = { channelId, threadTs, token };

        const slackFileErrors: string[] = [];
        let slackFileAttachments: Awaited<
          ReturnType<typeof extractHarperSlackFileAttachments>
        >["attachments"] = bootstrapAttachments;
        let slackImageInputs: Awaited<
          ReturnType<typeof extractHarperSlackFileAttachments>
        >["images"] = [];
        slackFileErrors.push(...bootstrapFileErrors);
        if (pendingUserFiles.length > 0) {
          pendingUserFiles = mergeHarperSlackFiles(pendingUserFiles);
          const grantedScopes = Array.isArray(integration.scopes)
            ? integration.scopes.map(clean)
            : [];
          if (!grantedScopes.includes("files:read")) {
            slackFileErrors.push(
              "Slack 파일을 읽을 권한이 없어요. Workspace 관리자가 Harper Slack 앱을 다시 연결해 주세요."
            );
          } else {
            const resolvedFiles: HarperSlackFile[] = [];
            for (const file of pendingUserFiles) {
              if (!needsHarperSlackFileInfo(file)) {
                resolvedFiles.push(file);
                continue;
              }
              const fileId = clean(file.id);
              if (!fileId) {
                slackFileErrors.push(
                  `${clean(file.name || file.title) || "Slack 파일"}: 파일 정보를 확인하지 못했어요.`
                );
                continue;
              }
              try {
                resolvedFiles.push(
                  await getHarperSlackFileInfo({ fileId, token })
                );
              } catch (error) {
                slackFileErrors.push(
                  `${clean(file.name || file.title || fileId)}: ${error instanceof Error ? error.message : "파일 정보를 확인하지 못했어요."}`
                );
              }
            }
            const extracted = await extractHarperSlackFileAttachments({
              files: resolvedFiles,
              token,
            });
            slackFileAttachments = extracted.attachments;
            slackImageInputs = extracted.images;
            slackFileErrors.push(...extracted.errors);
          }
        }

        const sharedMessageMetadata: OrgAgentMessageMetadata = {
          ...(slackFileAttachments.length > 0 || slackImageInputs.length > 0
            ? {
                attachments: [
                  ...slackFileAttachments.map((attachment) => ({
                    kind: attachment.kind,
                    mime: attachment.mime,
                    name: attachment.name,
                    size: attachment.size,
                    truncated: attachment.truncated,
                  })),
                  ...slackImageInputs.map((image) => ({
                    kind: "file" as const,
                    mime: image.mime,
                    name: image.name,
                    size: image.size,
                  })),
                ],
                slackFileAttachments,
              }
            : {}),
          ...(slackFileErrors.length > 0 ? { slackFileErrors } : {}),
          ...(bootstrapMarkerMetadata
            ? { slackRoleCreationBootstrap: bootstrapMarkerMetadata }
            : {}),
          historyTruncated,
          slackUserName,
          source: isButtonChoice
            ? "org_agent_slack_button_choice"
            : isRoleCreationBootstrap
              ? "org_role_creation_slack_bootstrap"
              : "org_agent_slack_user",
          ...(isButtonChoice && clean(job.choice_source_job_id)
            ? { slackChoiceSourceJobId: clean(job.choice_source_job_id) }
            : {}),
        };
        const llmUserMessage = buildHarperSlackFileLlmMessage({
          attachments: slackFileAttachments,
          errors: slackFileErrors,
          images: slackImageInputs,
          message:
            isRoleCreationBootstrap && !isSyntheticBootstrapMessage
              ? prompt
              : batchedPrompt,
        });
        const slackOrgAgentModel =
          slackImageInputs.length > 0
            ? ORG_AGENT_SOL_MODEL
            : getSlackOrgAgentModel();
        let roleConfirmationResult: Awaited<
          ReturnType<typeof runOrgRoleCreationChat>
        > | null = null;
        if (
          draftRoleCreation &&
          isButtonChoice &&
          clean(job.choice_source_job_id)
        ) {
          const { data: sourceJob, error: sourceJobError } = await (
            admin.from("slack_reply_jobs" as any) as any
          )
            .select("response_message_id, response_text")
            .eq("id", clean(job.choice_source_job_id))
            .maybeSingle();
          if (sourceJobError) throw sourceJobError;
          const sourceMessageId = Number(sourceJob?.response_message_id || 0);
          const parsedChoices = parseHarperSlackChoiceMarkers(
            clean(sourceJob?.response_text)
          ).choices;
          const choiceIndex = parsedChoices.findIndex(
            (choice) => choice.userMessage === prompt
          );
          if (sourceMessageId && choiceIndex >= 0) {
            const { data: sourceMessage, error: sourceMessageError } = await (
              admin.from("company_messages" as any) as any
            )
              .select("conversation_id, metadata")
              .eq("id", sourceMessageId)
              .eq("role_id", draftRoleCreation.roleId)
              .maybeSingle();
            if (sourceMessageError) throw sourceMessageError;
            const roleCreation = object(
              object(sourceMessage?.metadata).roleCreation
            );
            const confirmationChoice = Array.isArray(roleCreation.choices)
              ? object(roleCreation.choices[choiceIndex])
              : {};
            const decision =
              confirmationChoice.value === "yes" ||
              confirmationChoice.value === "no"
                ? confirmationChoice.value
                : null;
            const actionId = clean(confirmationChoice.actionId);
            if (decision && actionId) {
              const confirmed = await confirmRoleCreationChoice({
                actionId,
                assistantMessageMetadata: { slackReplyJobId: job.id },
                decision,
                messageId: sourceMessageId,
                messageType: "slack",
                responseLocale: slackAccess.member.locale ?? undefined,
                roleId: draftRoleCreation.roleId,
                slackAssistantUserId: integration.slack_bot_user_id,
                slackThreadId: thread.id,
                slackUserId,
                user: authData.user,
                workspaceId: channel.company_workspace_id,
              });
              let currentUserMessage = await findOrgAgentSlackUserMessage({
                admin,
                slackMessageTs: messageTs,
                slackThreadId: thread.id,
                workspaceId: channel.company_workspace_id,
              });
              if (!currentUserMessage) {
                const { data: confirmationUser, error: confirmationUserError } =
                  await (admin.from("company_messages" as any) as any)
                    .select(
                      "id, conversation_id, company_workspace_id, role_id, company_user_id, role, content, message_type, model, status, mentions, thinking_logs, metadata, created_at"
                    )
                    .eq("conversation_id", sourceMessage?.conversation_id)
                    .eq("role", "user")
                    .contains("metadata", {
                      roleCreationConfirmation: {
                        actionId,
                        decision,
                        kind: "user",
                        sourceMessageId,
                      },
                    })
                    .maybeSingle();
                if (confirmationUserError) throw confirmationUserError;
                currentUserMessage = confirmationUser
                  ? toOrgAgentMessage(confirmationUser as OrgAgentMessageRow)
                  : null;
              }
              if (confirmed.assistantMessage && currentUserMessage) {
                roleConfirmationResult = {
                  assistantMessage: confirmed.assistantMessage,
                  conversationId: clean(sourceMessage?.conversation_id),
                  kind: "message",
                  model: slackOrgAgentModel as OrgAgentModelId,
                  roleId: draftRoleCreation.roleId,
                  userMessage: currentUserMessage,
                };
              }
            }
          }
        }
        taskProgress = createSlackTaskProgress({
          channelId, threadTs, teamId, userId: slackUserId,
          locale: slackAccess.member.locale ?? undefined,
          call: (method, body) => slackApi(token, method, { ...body, chunks: JSON.stringify(body.chunks) }, AbortSignal.timeout(5000)),
          onError: error => console.warn("[org-agent/slack-turn:task-progress]", error),
        });
        taskProgress.update({ id: "response", label: responseStatus, status: "running" });
        const emitSlackAgentEvent = (event: string, data: unknown) => {
          if (event === "tool_status" && !slackTurnSignal?.aborted) taskProgress?.update(data);
          if (event === "error") taskProgressFailed = true;
          if (!verbose) return;
          if (event === "tool_debug") {
            const toolCall = data as OrgAgentToolDebugEvent;
            toolCalls.push(toolCall);
            console.info("[org-agent/slack-turn:tool]", {
              jobId: job.id,
              ...toolCall,
            });
          } else if (event === "llm_debug") {
            llmUsage = data as LlmDebugSummary;
            console.info("[org-agent/slack-turn:llm]", {
              jobId: job.id,
              ...llmUsage,
            });
          }
        };
        // Request start to the agent run: job, access and Slack thread reads.
        console.info("[org-agent/slack-turn:timing]", {
          jobId: job.id,
          phase,
          agentStartMs: Math.round(performance.now() - requestStartedAt),
        });
        const result =
          roleConfirmationResult ??
          (draftRoleCreation
            ? await runOrgRoleCreationChat({
                slackContext: { channelId, channelName: clean(channel.slack_channel_name) },
                assistantMessageMetadata: {
                  slackReplyJobId: job.id,
                  source: "org_role_creation_slack",
                },
                attachments: slackFileAttachments,
                emit: emitSlackAgentEvent,
                llmUserMessage,
                imageInputs: slackImageInputs,
                mentions: [],
                message: prompt,
                messageType: "slack",
                messageUserId: actorUserId,
                model: slackOrgAgentModel,
                responseLocale: slackAccess.member.locale ?? undefined,
                roleId: draftRoleCreation.roleId,
                slackAssistantUserId: integration.slack_bot_user_id,
                slackThreadId: thread.id,
                slackUserId,
                slackUserMessageTs: messageTs,
                surface: "slack",
                user: authData.user,
                userMessageMetadata: sharedMessageMetadata,
                workspaceId: channel.company_workspace_id,
              })
            : await runOrgAgentChat({
                assistantMessageMetadata: {
                  slackReplyJobId: job.id,
                  source: "org_agent_slack",
                },
                attachments: slackFileAttachments,
                debug: verbose,
                emit: emitSlackAgentEvent,
                mentions: [],
                llmUserMessage,
                imageInputs: slackImageInputs,
                message: prompt,
                messageType: "slack",
                // The verified Owner/Admin who wrote this Slack message. Tools that
                // act as the company (candidate contact, meetings) authorize the
                // source message by its author, as for web chat.
                messageUserId: actorUserId,
                model: slackOrgAgentModel,
                responseLocale: slackAccess.member.locale ?? undefined,
                onAssistantProgress: async (progressMessage) => {
                  pendingSlackProgressDelivery.current = (async () => {
                    try {
                      const {
                        data: storedProgress,
                        error: storedProgressError,
                      } = await (admin.from("company_messages" as any) as any)
                        .select("slack_message_ts")
                        .eq("id", progressMessage.id)
                        .maybeSingle();
                      if (storedProgressError) throw storedProgressError;
                      if (clean(storedProgress?.slack_message_ts)) return true;

                      const parsed = parseHarperSlackChoiceMarkers(
                        progressMessage.content
                      );
                      const targets = await loadSlackOrgLinkTargets({
                        admin,
                        message: parsed.text,
                        preferredRoleId: clean(thread.role_id) || null,
                        workspaceId: channel.company_workspace_id,
                      });
                      let progressText = renderSlackOrgLinks({
                        message: parsed.text,
                        publicSiteUrl,
                        ...targets,
                        workspaceId: channel.company_workspace_id,
                      });
                      progressText =
                        convertMarkdownLinksToSlackMrkdwn(progressText);
                      const posted = await postHarperSlackMessage({
                        channelId,
                        clientMessageId: stableSlackClientMessageId(
                          `${job.id}:progress`
                        ),
                        text: progressText,
                        threadTs,
                        token,
                        unfurlLinks: false,
                      });
                      const progressTs = clean(posted.ts);
                      if (!progressTs) {
                        throw new Error(
                          "Slack progress message has no timestamp"
                        );
                      }
                      const { error: progressUpdateError } = await (
                        admin.from("company_messages" as any) as any
                      )
                        .update({ slack_message_ts: progressTs })
                        .eq("id", progressMessage.id)
                        .is("slack_message_ts", null);
                      if (progressUpdateError) throw progressUpdateError;
                      // chat.postMessage clears Slack's transient thread status.
                      pendingSlackStatus = null;
                      return true;
                    } catch (progressError) {
                      // A progress delivery failure must never stop the tool
                      // loop or replace its verified terminal answer.
                      console.warn(
                        "[org-agent/slack-turn:progress-delivery]",
                        progressError
                      );
                      const { data: storedMessage } = await (
                        admin.from("company_messages" as any) as any
                      )
                        .select("metadata")
                        .eq("id", progressMessage.id)
                        .maybeSingle();
                      const { error: hideProgressError } = await (
                        admin.from("company_messages" as any) as any
                      )
                        .update({
                          message_type: "agent_internal",
                          metadata: {
                            ...object(storedMessage?.metadata),
                            source: "org_agent_progress_delivery_failed",
                          },
                          status: "failed",
                        })
                        .eq("id", progressMessage.id)
                        .is("slack_message_ts", null);
                      if (hideProgressError) {
                        console.error(
                          "[org-agent/slack-turn:hide-failed-progress]",
                          hideProgressError
                        );
                      }
                      return false;
                    }
                  })();
                  // Provider delivery proceeds concurrently with subsequent
                  // tool calls. The turn awaits it only at the final ordering
                  // boundary before posting the terminal message.
                  return true;
                },
                roleId: clean(thread.role_id) || null,
                slackAssistantUserId: integration.slack_bot_user_id,
                slackExecutionContext: {
                  channelDbId: channel.id,
                  channelId,
                  channelName: clean(channel.slack_channel_name) || channelId,
                  publicSiteUrl,
                  slackUserId,
                  sourceKey: job.id,
                  token,
                },
                slackThreadId: thread.id,
                slackUserId,
                slackUserMessageTs: messageTs,
                signal: slackTurnSignal,
                user: authData.user,
                userMessageMetadata: sharedMessageMetadata,
                turnRunId: job.id,
                workspaceId: channel.company_workspace_id,
              }));
        if (pendingSlackProgressDelivery.current) {
          await pendingSlackProgressDelivery.current;
          pendingSlackProgressDelivery.current = null;
        }
        slackTurnSignal.throwIfAborted();
        await assertSlackReplyJobCurrent({ admin, jobId: job.id });
        if (result.kind === "slack_proposal_draft") {
          responseText = result.presentationText;
          responseProposalId = result.proposalId;
          responseMessageId = 0;
        } else {
          responseText = result.assistantMessage.content;
          responseMessageId = result.assistantMessage.id;
          responseProposalId = null;
        }
        if (result.kind !== "slack_proposal_draft") {
          taskProgressFailed ||= result.assistantMessage.status === "failed";
          for (const log of result.assistantMessage.thinkingLogs ?? []) taskProgress?.update(log);
        }
        userMessageId = result.userMessage.id;
      }
      const { data: cachedJob, error: cacheError } = await (
        admin.from("slack_reply_jobs" as any) as any
      )
        .update({
          response_message_id: responseMessageId || null,
          response_proposal_id: responseProposalId,
          response_text: responseText,
          updated_at: new Date().toISOString(),
          user_message_id: userMessageId,
        })
        .eq("id", job.id)
        .in("status", ["queued", "processing", "retry"])
        .select("id")
        .maybeSingle();
      if (cacheError) throw cacheError;
      if (!cachedJob) {
        await assertSlackReplyJobCurrent({ admin, jobId: job.id });
        throw new Error("Slack reply job is no longer active");
      }
    }

    // response_text is the generation cutoff used by the enqueue RPC. Once it
    // is cached, a later Slack message starts a separate turn.
    slackTurnSignal.throwIfAborted();
    await assertSlackReplyJobCurrent({ admin, jobId: job.id });
    stopSlackJobWatch?.();
    stopSlackJobWatch = null;

    if (!slackResponseTs) {
      // Load presentation metadata on every delivery attempt, including a retry
      // with cached response_text. The notice never enters response_text/content.
      let deliveryMetadata: unknown = null;
      let messageRoleId: string | null = null;
      if (responseMessageId) {
        const { data, error } = await (admin.from("company_messages" as any) as any)
          .select("role_id, metadata")
          .eq("id", responseMessageId)
          .eq("company_workspace_id", channel.company_workspace_id)
          .single();
        if (error) throw error;
        deliveryMetadata = data.metadata;
        messageRoleId = clean(data.role_id) || null;
      } else if (responseProposalId) {
        const { data, error } = await (
          admin.from("company_agent_update_proposals" as any) as any
        )
          .select("message_metadata")
          .eq("id", responseProposalId)
          .eq("workspace_id", channel.company_workspace_id)
          .single();
        if (error) throw error;
        deliveryMetadata = data.message_metadata;
      }
      const committedBatch = object(object(deliveryMetadata).companyMessageBatch);
      if (clean(committedBatch.batchId)) {
        const { deliverCompanyMessageBatch } = await import("@/lib/org/agent/companyMessageDelivery.server");
        const receipts = await deliverCompanyMessageBatch({ batchId: clean(committedBatch.batchId), workspaceId: channel.company_workspace_id });
        const { error: completeError } = await (admin.from("slack_reply_jobs") as any).update({
          completed_at: new Date().toISOString(), locked_at: null, locked_by: null,
          slack_response_ts: receipts[0].slackMessageTs, response_message_id: responseMessageId,
          status: "completed", updated_at: new Date().toISOString(),
        }).eq("id", job.id).in("status", ["processing", "retry"]);
        if (completeError) throw completeError;
        taskProgressSucceeded = !taskProgressFailed;
        return NextResponse.json({ ok: true, outcome: "completed", phase: "reply", batchMessageCount: receipts.length });
      }
      const billingNotice = readBillingActionNotice(deliveryMetadata);
      const billingPresentation = billingNotice
        ? billingActionNoticeSlack(
            billingNotice,
            slackAccess.member.locale ??
              (await getOrgWorkspaceLocale(channel.company_workspace_id, admin))
          )
        : null;
      const parsedSlackResponse = parseHarperSlackChoiceMarkers(responseText);
      const companyInfoUrl = buildSlackWorkspacePageUrl({
        page: "team",
        publicSiteUrl,
        workspaceId: channel.company_workspace_id,
      });
      let slackResponseText: string;
      try {
        const preferredRoleId =
          clean(thread.role_id) ||
          messageRoleId ||
          clean(object(deliveryMetadata).preferredRoleId) ||
          null;
        const targets = await loadSlackOrgLinkTargets({
          admin,
          message: parsedSlackResponse.text,
          preferredRoleId,
          workspaceId: channel.company_workspace_id,
        });
        slackResponseText = renderSlackOrgLinks({
          message: parsedSlackResponse.text,
          publicSiteUrl,
          ...targets,
          workspaceId: channel.company_workspace_id,
        });
      } catch (error) {
        // A dynamic-link lookup failure must not block the company-side LLM
        // reply or expose private role or talent markers in Slack.
        console.warn("[org-agent/slack-turn:org-links]", error);
        slackResponseText = renderSlackOrgLinks({
          message: parsedSlackResponse.text,
          publicSiteUrl,
          roleTargets: [],
          talentTargets: [],
          workspaceId: channel.company_workspace_id,
        });
      }
      slackResponseText = renderOrgAgentCompanyInfoSlackLink(
        slackResponseText,
        companyInfoUrl
      ).text;
      if (!draftRoleCreation && roleLinkUser) {
        try {
          slackResponseText = await appendMissingInProgressSlackRoleLinks({
            admin,
            user: roleLinkUser,
            message: slackResponseText,
            workspaceId: channel.company_workspace_id,
          });
        } catch (error) {
          // A missing-link safeguard must not block the main Slack reply.
          console.warn("[org-agent/slack-turn:role-creation-links]", error);
        }
      }
      // A model pass may normalize a valid Slack link back to web Markdown.
      // Slack does not render `[label](url)`, so normalize HTTP links at the
      // final delivery boundary after every generated and appended fragment.
      slackResponseText = convertMarkdownLinksToSlackMrkdwn(slackResponseText);
      const localToolTrace = shouldShowLocalSlackToolTrace({
        nodeEnv: process.env.NODE_ENV,
        verbose,
      })
        ? formatOrgAgentSlackToolTrace(toolCalls)
        : "";
      const deliveredSlackText = [
        slackResponseText || "다음 행동을 선택해 주세요.",
        localToolTrace,
      ]
        .filter(Boolean)
        .join("\n\n");
      const slackBlocks = buildHarperSlackChoiceBlocks({
        choices: parsedSlackResponse.choices,
        maxBlocks: billingPresentation ? 49 : 50,
        sourceJobId: job.id,
        text: deliveredSlackText,
      });
      const deliveredBlocks = billingPresentation
        ? [...slackBlocks, ...billingPresentation.blocks]
        : slackBlocks;
      // Slack clears the assistant thread status automatically after
      // chat.postMessage.
      const posted = await postHarperSlackMessage({
        // Use an explicit mrkdwn Block Kit section for every reply. The
        // top-level text remains a notification/accessibility fallback.
        blocks: deliveredBlocks,
        channelId,
        clientMessageId: job.id,
        text: [deliveredSlackText, billingPresentation?.text]
          .filter(Boolean)
          .join("\n\n"),
        threadTs,
        token,
        unfurlLinks: false,
      });
      slackResponseTs = clean(posted.ts);
      // Slack automatically clears the thread status after the app replies.
      pendingSlackStatus = null;
    }
    if (!slackResponseTs) throw new Error("Slack response has no timestamp");
    taskProgressSucceeded = !taskProgressFailed;
    const now = new Date().toISOString();
    if (responseProposalId) {
      const { data: activatedData, error: activatedError } = await (
        admin.rpc as any
      )("activate_slack_company_agent_update_proposal_v1", {
        p_proposal_id: responseProposalId,
        p_slack_bot_user_id: clean(integration.slack_bot_user_id),
        p_slack_message_ts: slackResponseTs,
      });
      if (activatedError) throw activatedError;
      const activated =
        activatedData && typeof activatedData === "object"
          ? (activatedData as Record<string, unknown>)
          : {};
      if (clean(activated.status) !== "pending") {
        throw new Error(
          `Slack proposal activation failed: ${clean(activated.status) || "unknown"}`
        );
      }
      responseMessageId = Number(activated.presented_message_id || 0);
      if (!responseMessageId) {
        throw new Error("Activated Slack proposal has no assistant message");
      }
    }
    if (!responseProposalId) {
      const { data: finalizedData, error: finalizedError } = await (
        admin.rpc as any
      )("finalize_slack_company_agent_reply_v1", {
        p_job_id: job.id,
        p_slack_bot_user_id: clean(integration.slack_bot_user_id),
        p_slack_message_ts: slackResponseTs,
      });
      if (finalizedError) throw finalizedError;
      const finalized =
        finalizedData && typeof finalizedData === "object"
          ? (finalizedData as Record<string, unknown>)
          : {};
      if (clean(finalized.status) !== "completed") {
        throw new Error(
          `Slack reply finalization failed: ${clean(finalized.status) || "unknown"}`
        );
      }
      responseMessageId = Number(finalized.response_message_id || 0);
      if (!responseMessageId) {
        throw new Error("Finalized Slack reply has no assistant message");
      }
      return NextResponse.json({
        ok: true,
        outcome: "completed",
        phase: "reply",
        replyElapsedSeconds: elapsedSeconds(requestStartedAt),
        ...(verbose && { toolCalls }),
        ...verboseLlmUsagePayload(verbose, llmUsage),
      });
    }
    const { error: threadUpdateError } = await (
      admin.from("company_slack_threads" as any) as any
    )
      .update({
        created_by_harper: true,
        updated_at: now,
      })
      .eq("id", thread.id);
    if (threadUpdateError) throw threadUpdateError;

    // Mark the job completed last. If the worker dies before this update, the
    // persisted message timestamp above lets the retry skip chat.postMessage.
    const { error: completionError } = await (
      admin.from("slack_reply_jobs" as any) as any
    )
      .update({
        completed_at: now,
        locked_at: null,
        locked_by: null,
        slack_response_ts: slackResponseTs,
        response_message_id: responseMessageId,
        status: "completed",
        updated_at: now,
      })
      .eq("id", job.id);
    if (completionError) throw completionError;
    return NextResponse.json({
      ok: true,
      outcome: "completed",
      phase: "reply",
      replyElapsedSeconds: elapsedSeconds(requestStartedAt),
      ...(verbose && { toolCalls }),
      ...verboseLlmUsagePayload(verbose, llmUsage),
    });
  } catch (error) {
    if (pendingSlackStatus) {
      await setHarperSlackThreadStatus({
        ...pendingSlackStatus,
        status: "",
      }).catch((statusError) =>
        console.warn("[org-agent/slack-turn:clear-status]", statusError)
      );
    }
    if (
      error instanceof SlackReplyJobSupersededError ||
      (slackTurnSignal?.aborted && !slackTurnTimeBudgetExpired)
    ) {
      taskProgressSuperseded = true;
      if (activeAdmin && activeJobId) {
        await discardSupersededSlackReply({
          admin: activeAdmin,
          jobId: activeJobId,
        }).catch((discardError) =>
          console.warn(
            "[org-agent/slack-turn:discard-superseded]",
            discardError
          )
        );
      }
      return supersededSlackTurnResponse(requestStartedAt);
    }
    console.error("[org-agent/slack-turn]", error);
    return toInternalApiErrorResponse(error, "Failed to run Slack agent turn");
  } finally {
    // A superseded turn did not fail; showing its progress as an error put
    // "문제가 발생했습니다" in the company's thread (vooy, 11/24 16:53).
    if (taskProgressSuperseded) await taskProgress?.discard();
    else await taskProgress?.finish(taskProgressSucceeded);
    if (pendingSlackProgressDelivery.current) {
      await pendingSlackProgressDelivery.current.catch(() => false);
    }
    stopSlackJobWatch?.();
  }
}

export async function POST(req: NextRequest) {
  try {
    requireInternalWorkerSecret(req);
    const body = (await req.json().catch(() => ({}))) as {
      jobId?: string;
      phase?: SlackTurnPhase;
      verbose?: boolean;
    };
    return processSlackTurn({
      jobId: clean(body.jobId),
      phase: body.phase,
      publicSiteUrl: getPublicSiteUrlFromRequest(req),
      verbose: body.verbose === true,
    });
  } catch (error) {
    return toInternalApiErrorResponse(error, "Failed to run Slack agent turn");
  }
}
