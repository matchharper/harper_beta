import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { withIsMobile } from "@/lib/requestDevice";
import {
  TALENT_MESSAGE_TYPE_ONBOARDING_ADDITIONAL_QUESTION_SELECTION,
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NEXT_STEPS,
  TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP,
  TALENT_MESSAGE_TYPE_ONBOARDING_INITIAL_SEARCH_STARTED,
  TALENT_MESSAGE_TYPE_SESSION_REENGAGEMENT_SKIP,
} from "@/lib/talentOnboarding/onboarding";
import {
  TALENT_PENDING_QUESTION_PREFIX,
  type TalentMessageRow,
} from "@/lib/talentOnboarding/models";
import { stripPostgresUnsafeChars } from "@/lib/textSanitization";
import { notifyUnsupportedUnicodeEscapeError } from "@/lib/errorAlert";
import { CAREER_COACHING_ACTIVITY_MESSAGE_TYPE } from "@/lib/career/careerCoachingActivitySchema";

const HIDDEN_MESSAGE_TYPES = new Set([
  TALENT_MESSAGE_TYPE_ONBOARDING_ADDITIONAL_QUESTION_SELECTION,
  TALENT_MESSAGE_TYPE_SESSION_REENGAGEMENT_SKIP,
]);

const MESSAGE_HISTORY_COLUMNS = "id, conversation_id, user_id, role, content, message_type, payload, thinking_logs, created_at";

function readMessageHistory<T extends { error: { code: string } | null }>(
  admin: TalentAdminClient,
  forModel: boolean,
  read: (table: ReturnType<typeof messageHistoryTable>) => PromiseLike<T>,
) {
  if (!forModel) return read(messageHistoryTable(admin, "talent_messages"));
  return Promise.resolve(read(messageHistoryTable(admin, "career_model_messages"))).then(result =>
    result.error?.code === "PGRST205" || result.error?.code === "42P01"
      ? read(messageHistoryTable(admin, "talent_messages")) : result);
}

function messageHistoryTable(admin: TalentAdminClient, name: "talent_messages" | "career_model_messages") {
  // Both readers expose these same message columns.
  return admin.from(name as "talent_messages");
}

function removeHiddenMessages(messages: TalentMessageRow[]) {
  return messages.filter(
    (message) => !HIDDEN_MESSAGE_TYPES.has(message.message_type ?? "") &&
      !(message.payload && typeof message.payload === "object" && !Array.isArray(message.payload) && (message.payload.hidden === true || (message.message_type === "career_form" && message.payload.presentationDeferred === true)))
  );
}

export async function fetchMessages(args: {
  admin: TalentAdminClient;
  conversationId: string;
}) {
  const { admin, conversationId } = args;
  const { data, error } = await admin
    .from("talent_messages")
    .select(
      "id, conversation_id, user_id, role, content, message_type, payload, thinking_logs, created_at"
    )
    .eq("conversation_id", conversationId)
    .order("id", { ascending: true });

  if (error) {
    throw new Error(error.message ?? "Failed to load talent_messages");
  }

  return removeHiddenMessages((data ?? []) as TalentMessageRow[]);
}

export async function fetchMessagesAfterId(args: {
  admin: TalentAdminClient;
  afterMessageId: number;
  conversationId: string;
  userMessagesBeforeId?: number;
}) {
  const pageSize = 100;
  const messages: TalentMessageRow[] = [];
  let cursor = args.afterMessageId;

  while (true) {
    const { data, error } = await readMessageHistory(args.admin, true, table => {
      const query = table.select(MESSAGE_HISTORY_COLUMNS)
        .eq("conversation_id", args.conversationId)
        .gt("id", cursor)
        .order("id", { ascending: true })
        .limit(pageSize);
      return args.userMessagesBeforeId === undefined
        ? query : query.or(`role.neq.user,id.lt.${args.userMessagesBeforeId}`);
    });

    if (error) {
      throw new Error(
        error.message ?? "Failed to load talent_messages after cursor"
      );
    }

    const page = (data ?? []) as TalentMessageRow[];
    if (page.length === 0) break;

    messages.push(...removeHiddenMessages(page));
    cursor = page[page.length - 1]?.id ?? cursor;
    if (page.length < pageSize) break;
  }

  return messages;
}

export async function fetchOnboardingCompletionWrapupMessage(args: {
  admin: TalentAdminClient;
  conversationId: string;
  userId: string;
}) {
  const { data: existing, error: existingError } = await args.admin
    .from("talent_messages")
    .select(
      "id, conversation_id, user_id, role, content, message_type, payload, thinking_logs, created_at"
    )
    .eq("conversation_id", args.conversationId)
    .eq("user_id", args.userId)
    .eq("message_type", TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existingError) {
    throw new Error(
      existingError.message ?? "Failed to read onboarding completion wrap-up"
    );
  }

  return existing ? (existing as TalentMessageRow) : null;
}

export async function fetchOnboardingCompletionNextStepsMessage(args: {
  admin: TalentAdminClient;
  conversationId: string;
  userId: string;
}) {
  const { data: existing, error: existingError } = await args.admin
    .from("talent_messages")
    .select(
      "id, conversation_id, user_id, role, content, message_type, payload, thinking_logs, created_at"
    )
    .eq("conversation_id", args.conversationId)
    .eq("user_id", args.userId)
    .eq("message_type", TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NEXT_STEPS)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existingError) {
    throw new Error(
      existingError.message ?? "Failed to read onboarding completion next steps"
    );
  }

  return existing ? (existing as TalentMessageRow) : null;
}

export async function fetchOnboardingInitialSearchStartedMessage(args: {
  admin: TalentAdminClient;
  conversationId: string;
  userId: string;
}) {
  const { data: existing, error: existingError } = await args.admin
    .from("talent_messages")
    .select(
      "id, conversation_id, user_id, role, content, message_type, payload, thinking_logs, created_at"
    )
    .eq("conversation_id", args.conversationId)
    .eq("user_id", args.userId)
    .eq("message_type", TALENT_MESSAGE_TYPE_ONBOARDING_INITIAL_SEARCH_STARTED)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existingError) {
    throw new Error(
      existingError.message ??
        "Failed to read onboarding initial search started message"
    );
  }

  return existing ? (existing as TalentMessageRow) : null;
}

export async function insertOnboardingCompletionWrapupMessage(args: {
  admin: TalentAdminClient;
  content: string;
  conversationId: string;
  isMobile?: boolean | null;
  thinkingLogs?: string[];
  userId: string;
}) {
  const content = stripPostgresUnsafeChars(args.content).trim();
  if (!content) {
    throw new Error("Onboarding completion wrap-up content is required");
  }

  const existing = await fetchOnboardingCompletionWrapupMessage(args);
  if (existing) return existing;

  const { data, error } = await args.admin
    .from("talent_messages")
    .insert(
      withIsMobile(
        {
          conversation_id: args.conversationId,
          content,
          message_type: TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP,
          role: "assistant",
          thinking_logs: args.thinkingLogs ?? null,
          user_id: args.userId,
        },
        args.isMobile
      )
    )
    .select("*")
    .single();

  if (error || !data) {
    await notifyUnsupportedUnicodeEscapeError({
      conversationId: args.conversationId,
      error,
      metadata: {
        contentLength: content.length,
        messageType: TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_WRAPUP,
      },
      route: "talentOnboardingMessageStore",
      stage: "talent_messages.insert:onboarding_completion_wrapup",
      userId: args.userId,
    });
    throw new Error(
      error?.message ?? "Failed to insert onboarding completion wrap-up"
    );
  }

  return data as TalentMessageRow;
}

export async function insertOnboardingInitialSearchStartedMessage(args: {
  admin: TalentAdminClient;
  content: string;
  conversationId: string;
  isMobile?: boolean | null;
  userId: string;
}) {
  const content = stripPostgresUnsafeChars(args.content).trim();
  if (!content) {
    throw new Error("Onboarding initial search started content is required");
  }

  const existing = await fetchOnboardingInitialSearchStartedMessage(args);
  if (existing) return existing;

  const { data, error } = await args.admin
    .from("talent_messages")
    .insert(
      withIsMobile(
        {
          conversation_id: args.conversationId,
          content,
          message_type: TALENT_MESSAGE_TYPE_ONBOARDING_INITIAL_SEARCH_STARTED,
          role: "assistant",
          user_id: args.userId,
        },
        args.isMobile
      )
    )
    .select("*")
    .single();

  if (error || !data) {
    await notifyUnsupportedUnicodeEscapeError({
      conversationId: args.conversationId,
      error,
      metadata: {
        contentLength: content.length,
        messageType: TALENT_MESSAGE_TYPE_ONBOARDING_INITIAL_SEARCH_STARTED,
      },
      route: "talentOnboardingMessageStore",
      stage: "talent_messages.insert:onboarding_initial_search_started",
      userId: args.userId,
    });
    throw new Error(
      error?.message ??
        "Failed to insert onboarding initial search started message"
    );
  }

  return data as TalentMessageRow;
}

export async function insertOnboardingCompletionNextStepsMessage(args: {
  admin: TalentAdminClient;
  content: string;
  conversationId: string;
  isMobile?: boolean | null;
  userId: string;
}) {
  const content = stripPostgresUnsafeChars(args.content).trim();
  if (!content) {
    throw new Error("Onboarding completion next steps content is required");
  }

  const existing = await fetchOnboardingCompletionNextStepsMessage(args);
  if (existing) return existing;

  const { data, error } = await args.admin
    .from("talent_messages")
    .insert(
      withIsMobile(
        {
          conversation_id: args.conversationId,
          content,
          message_type: TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NEXT_STEPS,
          role: "assistant",
          user_id: args.userId,
        },
        args.isMobile
      )
    )
    .select("*")
    .single();

  if (error || !data) {
    await notifyUnsupportedUnicodeEscapeError({
      conversationId: args.conversationId,
      error,
      metadata: {
        contentLength: content.length,
        messageType: TALENT_MESSAGE_TYPE_ONBOARDING_COMPLETION_NEXT_STEPS,
      },
      route: "talentOnboardingMessageStore",
      stage: "talent_messages.insert:onboarding_completion_next_steps",
      userId: args.userId,
    });
    throw new Error(
      error?.message ?? "Failed to insert onboarding completion next steps"
    );
  }

  return data as TalentMessageRow;
}

export async function fetchRecentMessages(args: {
  admin: TalentAdminClient;
  conversationId: string;
  limit?: number;
  userMessagesBeforeId?: number;
  forModel?: boolean;
}) {
  const { admin, conversationId, limit = 24 } = args;
  const { data, error } = await readMessageHistory(admin, args.forModel === true, table => {
    const query = table.select(MESSAGE_HISTORY_COLUMNS)
      .eq("conversation_id", conversationId)
      .neq("message_type", "career_turn_activity")
      .neq("message_type", CAREER_COACHING_ACTIVITY_MESSAGE_TYPE)
      .neq("message_type", "application_start_offer")
      .neq("message_type", "simulation_session")
      .neq("message_type", "simulation_action")
      .or("payload->>hidden.is.null,payload->>hidden.eq.false")
      .order("id", { ascending: false })
      .limit(limit);
    return args.userMessagesBeforeId === undefined
      ? query : query.or(`role.neq.user,id.lt.${args.userMessagesBeforeId}`);
  });

  if (error) {
    throw new Error(error.message ?? "Failed to load recent talent_messages");
  }

  return removeHiddenMessages(((data ?? []) as TalentMessageRow[]).reverse());
}

export async function fetchVisibleMessagesPage(args: {
  admin: TalentAdminClient;
  conversationId: string;
  limit?: number;
  beforeMessageId?: number | null;
  /** Reads only this person's rows, for a read that starts before the conversation is known to be theirs. */
  userId?: string;
}) {
  const { admin, conversationId, limit = 20, beforeMessageId, userId } = args;
  const pageSize = Math.max(1, Math.min(limit, 100));
  const visibleRows: TalentMessageRow[] = [];
  const batchSize = Math.min(Math.max(pageSize + 1, 40), 100);
  let cursor = beforeMessageId ?? null;

  while (visibleRows.length <= pageSize) {
    let query = admin
      .from("talent_messages")
      .select(
        "id, conversation_id, user_id, role, content, message_type, payload, thinking_logs, created_at"
      )
      .eq("conversation_id", conversationId)
      .not("content", "like", `${TALENT_PENDING_QUESTION_PREFIX}%`)
      .order("id", { ascending: false })
      .limit(batchSize);

    if (cursor) {
      query = query.lt("id", cursor);
    }
    if (userId) {
      query = query.eq("user_id", userId);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(
        error.message ?? "Failed to load visible talent_messages"
      );
    }

    const rawRows = (data ?? []) as TalentMessageRow[];
    if (rawRows.length === 0) break;

    visibleRows.push(...removeHiddenMessages(rawRows));
    cursor = rawRows[rawRows.length - 1]?.id ?? null;

    if (rawRows.length < batchSize || !cursor) break;
  }

  const hasMore = visibleRows.length > pageSize;
  const pageRows = hasMore ? visibleRows.slice(0, pageSize) : visibleRows;
  const oldestRow = pageRows[pageRows.length - 1] ?? null;

  return {
    messages: pageRows.reverse(),
    nextBeforeMessageId: hasMore && oldestRow ? oldestRow.id : null,
  };
}

export async function countUserChatTurns(args: {
  admin: TalentAdminClient;
  conversationId: string;
  messageTypes?: string[];
}) {
  const { admin, conversationId, messageTypes = ["chat", "call_transcript"] } = args;
  const { count, error } = await admin
    .from("talent_messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("role", "user")
    .in("message_type", messageTypes);

  if (error) {
    throw new Error(error.message ?? "Failed to count user chat turns");
  }

  return count ?? 0;
}
