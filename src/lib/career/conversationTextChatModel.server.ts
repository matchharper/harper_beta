import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readCareerSourceTextChatModel, resolveCareerTextChatModel } from "./textChatModelConfig";

type ConversationScope = { admin: TalentAdminClient; userId: string; conversationId: string };

/**
 * The payload of the person's newest message in this conversation that recorded their request's server-resolved
 * choices (chat model, conversation version, recommendation pace, evaluator, prompt experiment). A turn whose own source
 * records none, such as a saved form or call answer, follows these as server events do. Harper's replies record only
 * the model their turn ran with, so they are not read: one that ran on the default would carry it forward.
 */
export async function readCareerConversationChoicePayload(args: ConversationScope): Promise<unknown> {
  const { data, error } = await args.admin.from("talent_messages")
    .select("payload")
    .eq("user_id", args.userId).eq("conversation_id", args.conversationId).eq("role", "user")
    .not("payload->>careerTextChatModel", "is", null)
    .order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data?.payload;
}

/** Server events reuse the last server-resolved choice recorded in this conversation. */
export async function readCareerConversationTextChatModel(args: ConversationScope) {
  return readCareerSourceTextChatModel(await readCareerConversationChoicePayload(args)) ?? resolveCareerTextChatModel(undefined);
}
