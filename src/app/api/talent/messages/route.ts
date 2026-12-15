import { hydrateMockInterviewOffers } from "@/lib/career/mockInterviewOffers.server";
import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import {
  fetchVisibleMessagesPage,
  getTalentSupabaseAdmin,
  toTalentMessageResponse,
  type TalentConversationRow,
  type TalentMessageRow,
} from "@/lib/talentOnboarding/server";
import {
  fetchTalentOpportunityHistoryByIds,
  fetchTalentPostingCardsByRoleIds,
  toCandidateOpportunityResponse,
  type TalentOpportunityHistoryItem,
} from "@/lib/talentOpportunity";
import { extractPostingRoleIdsFromText } from "@/lib/career/postingLinks";
import { hydrateOpportunityRunsForMessages } from "@/lib/opportunityDiscovery/store";
import { hideCareerForm } from "@/lib/career/forms/server";
import { parseCareerForm } from "@/lib/career/forms/schema";

const parsePositiveIntegerParam = (
  value: string | null,
  fallback: number,
  max: number
) => {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(Math.floor(parsed), max));
};

const parseBeforeMessageIdParam = (value: string | null) =>
  value && /^\d+$/.test(value) ? Number(value) : null;

const parsePositiveMessageId = (value: unknown) => {
  const messageId = Number(value);
  return Number.isSafeInteger(messageId) && messageId > 0 ? messageId : null;
};

async function fetchConversation(args: {
  admin: ReturnType<typeof getTalentSupabaseAdmin>;
  conversationId: string | null;
  userId: string;
}) {
  let query = args.admin
    .from("talent_conversations")
    .select("*")
    .eq("user_id", args.userId);

  if (args.conversationId) {
    query = query.eq("id", args.conversationId);
  }

  const { data, error } = await query
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message ?? "Failed to read talent_conversations");
  }

  return (data ?? null) as TalentConversationRow | null;
}

export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = getTalentSupabaseAdmin();
    const conversationId =
      req.nextUrl.searchParams.get("conversationId")?.trim() || null;
    const messageLimit = parsePositiveIntegerParam(
      req.nextUrl.searchParams.get("messageLimit"),
      20,
      100
    );
    const beforeMessageId = parseBeforeMessageIdParam(
      req.nextUrl.searchParams.get("beforeMessageId")
    );
    const locale =
      req.nextUrl.searchParams.get("locale") ??
      req.cookies.get("NEXT_LOCALE")?.value ??
      null;
    const readPage = (id: string) =>
      fetchVisibleMessagesPage({
        admin,
        beforeMessageId,
        conversationId: id,
        limit: messageLimit,
        userId: user.id,
      });
    // A named conversation's messages are read alongside the check that it is theirs, and used only if it is.
    const namedPage = conversationId
      ? readPage(conversationId).then(
          (page) => ({ page }),
          (error: unknown) => ({ error })
        )
      : null;
    const conversation = await fetchConversation({
      admin,
      conversationId,
      userId: user.id,
    });

    if (!conversation) {
      return NextResponse.json({
        ok: true,
        conversation: null,
        messages: [],
        nextBeforeMessageId: null,
      });
    }

    const named = namedPage && conversation.id === conversationId ? await namedPage : null;
    if (named && "error" in named) throw named.error;
    const { messages, nextBeforeMessageId } = named
      ? named.page
      : await readPage(conversation.id);
    const visibleMessages = messages.filter(
      (message) => !(message.message_type ?? "").startsWith("mock_interview") &&
        !(message.payload && typeof message.payload === "object" && !Array.isArray(message.payload) && message.payload.hidden === true)
    );
    const messageIds = visibleMessages
      .map((message) => message.id)
      .filter((id): id is number => typeof id === "number");
    const previewByMessageId = new Map<
      number,
      TalentOpportunityHistoryItem[]
    >();
    const postingRoleIdsByMessageId = new Map<number, string[]>();

    if (messageIds.length > 0) {
      const { data: previewRows, error: previewError } = await ((
        admin.from("talent_opportunity_chat_preview" as any) as any
      )
        .select("assistant_message_id, recommendation_id, rank")
        .in("assistant_message_id", messageIds)
        .order("rank", { ascending: true }) as any);

      if (!previewError && Array.isArray(previewRows)) {
        const opportunityById = new Map<
          string,
          Awaited<ReturnType<typeof fetchTalentOpportunityHistoryByIds>>[number]
        >();
        const missingRecommendationIds = previewRows
          .map((row) => String(row.recommendation_id ?? "").trim())
          .filter(Boolean);

        if (missingRecommendationIds.length > 0) {
          const previewOpportunities = await fetchTalentOpportunityHistoryByIds(
            {
              admin,
              ids: missingRecommendationIds,
              locale,
              userId: user.id,
            }
          );

          for (const item of previewOpportunities) {
            opportunityById.set(item.id, item);
          }
        }

        for (const row of previewRows) {
          const messageId = Number(row.assistant_message_id);
          const item = opportunityById.get(String(row.recommendation_id));
          if (!Number.isFinite(messageId) || !item) continue;
          const current = previewByMessageId.get(messageId) ?? [];
          current.push(item);
          previewByMessageId.set(messageId, current);
        }
      }
    }

    for (const message of visibleMessages) {
      const messageId = Number(message.id);
      if (!Number.isFinite(messageId)) continue;
      const postingRoleIds = extractPostingRoleIdsFromText(
        String(message.content ?? "")
      );
      if (postingRoleIds.length > 0) {
        postingRoleIdsByMessageId.set(messageId, postingRoleIds);
      }
    }

    const postingRoleIds = Array.from(
      new Set(
        Array.from(postingRoleIdsByMessageId.values()).flatMap((ids) => ids)
      )
    );
    if (postingRoleIds.length > 0) {
      const postingCards = await fetchTalentPostingCardsByRoleIds({
        admin,
        locale,
        roleIds: postingRoleIds,
        userId: user.id,
      });
      const postingCardByRoleId = new Map(
        postingCards.map((item) => [item.roleId, item])
      );

      for (const [messageId, roleIds] of Array.from(
        postingRoleIdsByMessageId.entries()
      )) {
        const current = previewByMessageId.get(messageId) ?? [];
        const seenRoleIds = new Set(current.map((item) => item.roleId));
        const next = [...current];

        for (const roleId of roleIds) {
          const item = postingCardByRoleId.get(roleId);
          if (!item || seenRoleIds.has(item.roleId)) continue;
          seenRoleIds.add(item.roleId);
          next.push(item);
        }

        if (next.length > 0) {
          previewByMessageId.set(messageId, next);
        }
      }
    }

    const serializedMessages = await hydrateMockInterviewOffers({
      admin,
      userId: user.id,
      messages: visibleMessages.map((message) => ({
        ...toTalentMessageResponse(message as TalentMessageRow),
        opportunityPreview: (previewByMessageId.get(message.id) ?? []).map(
          toCandidateOpportunityResponse
        ),
      })),
    });
    let hydratedMessages = serializedMessages;
    try {
      hydratedMessages = await hydrateOpportunityRunsForMessages({
        admin,
        messages: serializedMessages,
        userId: user.id,
      });
    } catch (error) {
      console.warn(
        "[career] Failed to hydrate recommendation search status for messages",
        error
      );
    }

    return NextResponse.json({
      ok: true,
      conversation: {
        id: conversation.id,
        stage: conversation.stage,
      },
      messages: hydratedMessages,
      nextBeforeMessageId,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load messages";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** A ZWJ family emoji is 11 UTF-16 units; anything longer is not one emoji. */
const MAX_REACTION_LENGTH = 32;

/** The person's emoji on one of their conversation's messages: `reaction` sets or replaces it, null removes it. */
export async function PATCH(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      conversationId?: unknown;
      messageId?: unknown;
      reaction?: unknown;
    };
    const conversationId = String(body.conversationId ?? "").trim();
    const messageId = parsePositiveMessageId(body.messageId);
    const reaction =
      body.reaction === null
        ? null
        : typeof body.reaction === "string"
          ? body.reaction.trim()
          : undefined;
    if (
      messageId === null ||
      reaction === undefined ||
      (reaction !== null && (!reaction || reaction.length > MAX_REACTION_LENGTH))
    ) {
      return NextResponse.json(
        { error: "messageId and reaction are required" },
        { status: 400 }
      );
    }

    const admin = getTalentSupabaseAdmin();
    const ownMessage = () => {
      const query = admin
        .from("talent_messages")
        .select("id,payload")
        .eq("id", messageId)
        .eq("user_id", user.id);
      return conversationId ? query.eq("conversation_id", conversationId) : query;
    };
    const { data: message, error: messageError } = await ownMessage().maybeSingle();
    if (messageError) {
      throw new Error(messageError.message ?? "Failed to read talent message");
    }
    if (!message) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }

    // The rest of the payload is kept as stored; only the reaction key changes.
    const payload: Record<string, unknown> =
      message.payload && typeof message.payload === "object" && !Array.isArray(message.payload)
        ? { ...message.payload }
        : {};
    if (reaction === null) delete payload.reaction;
    else payload.reaction = { emoji: reaction, at: new Date().toISOString() };

    const update = admin
      .from("talent_messages")
      .update({ payload: payload as TalentMessageRow["payload"] })
      .eq("id", messageId)
      .eq("user_id", user.id);
    const { error: updateError } = await (conversationId
      ? update.eq("conversation_id", conversationId)
      : update);
    if (updateError) {
      throw new Error(updateError.message ?? "Failed to save the reaction");
    }

    return NextResponse.json({ ok: true, messageId, reaction });
  } catch (error) {
    console.error("[career] Failed to save a message reaction", error);
    return NextResponse.json(
      { error: "Failed to save the reaction" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      conversationId?: unknown;
      messageId?: unknown;
    };
    const conversationId = String(body.conversationId ?? "").trim();
    const messageId = parsePositiveMessageId(body.messageId);
    if (!conversationId || messageId === null) {
      return NextResponse.json(
        { error: "conversationId and messageId are required" },
        { status: 400 }
      );
    }

    const admin = getTalentSupabaseAdmin();
    const { data: message, error: messageError } = await admin
      .from("talent_messages")
      .select("id,role,message_type,payload")
      .eq("id", messageId)
      .eq("conversation_id", conversationId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (messageError) {
      throw new Error(messageError.message ?? "Failed to read talent message");
    }
    if (!message) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }

    if (["career_form", "career_form_presentation", "career_form_response"].includes(message.message_type ?? "")) {
      const payload = message.payload && typeof message.payload === "object" && !Array.isArray(message.payload) ? message.payload : null;
      const formId = parseCareerForm(payload)?.formId ?? (typeof payload?.formId === "number" ? payload.formId : null);
      if (formId) {
        await hideCareerForm({ admin, userId: user.id, conversationId, formId });
        return NextResponse.json({ ok: true, deletedMessageId: messageId, hiddenFormId: formId });
      }
    }

    const retainedSource = await (admin.rpc as any)("hide_career_work_source", {
      p_user_id: user.id, p_conversation_id: conversationId, p_message_id: messageId,
    });
    if (retainedSource.error) throw retainedSource.error;
    if (retainedSource.data) return NextResponse.json({ ok: true, deletedMessageId: messageId });

    const deletedMessageIds = [messageId];
    const messagePayload = message.payload && typeof message.payload === "object" && !Array.isArray(message.payload)
      ? message.payload : null;
    const replyId = messagePayload?.careerTextReplyId;
    if (message.role === "assistant" && ["chat", "career_turn_activity"].includes(message.message_type ?? "") && typeof replyId === "string") {
      const replyRows = () => admin.from("talent_messages")
        .select("id")
        .eq("user_id", user.id)
        .eq("conversation_id", conversationId)
        .eq("role", "assistant");
      const results = await Promise.all([
        replyRows().in("message_type", ["chat", "career_turn_activity"]).eq("payload->>careerTextReplyId", replyId),
        replyRows().eq("message_type", "browser_session").eq("payload->>artifactReplyId", replyId),
        // The words the reply said before its work began belong to the same reply.
        replyRows().eq("message_type", "chat").eq("payload->>careerPrefaceReplyId", replyId),
      ]);
      for (const result of results) {
        if (result.error) throw result.error;
        for (const row of result.data ?? []) {
          if (row.id !== messageId) deletedMessageIds.push(row.id);
        }
      }
    }

    const cleanupResults = await Promise.all([
      (admin.from("talent_opportunity_chat_preview" as any) as any)
        .delete()
        .in("assistant_message_id", deletedMessageIds),
      admin
        .from("talent_activity_events")
        .delete()
        .eq("talent_id", user.id)
        .in("message_id", deletedMessageIds),
      (admin.from("talent_conversation_summaries" as any) as any)
        .delete()
        .eq("talent_id", user.id)
        .eq("conversation_id", conversationId)
        .or(`from_message_id.in.(${deletedMessageIds.join(",")}),to_message_id.in.(${deletedMessageIds.join(",")})`),
      admin
        .from("career_email_messages")
        .update({ talent_message_id: null })
        .eq("talent_id", user.id)
        .in("talent_message_id", deletedMessageIds),
      admin
        .from("company_talent_requests")
        .update({ talent_source_message_id: null })
        .eq("talent_id", user.id)
        .in("talent_source_message_id", deletedMessageIds),
    ]);
    const cleanupError = cleanupResults.find((result) => result.error)?.error;
    if (cleanupError) {
      throw new Error(cleanupError.message ?? "Failed to clean up talent message");
    }

    const { error: deleteError } = await admin
      .from("talent_messages")
      .delete()
      .in("id", deletedMessageIds)
      .eq("conversation_id", conversationId)
      .eq("user_id", user.id);
    if (deleteError) {
      throw new Error(deleteError.message ?? "Failed to delete talent message");
    }

    return NextResponse.json({ ok: true, deletedMessageId: messageId, deletedMessageIds });
  } catch (error) {
    console.error("[career] Failed to delete message", error);
    return NextResponse.json(
      { error: "Failed to delete message" },
      { status: 500 }
    );
  }
}
