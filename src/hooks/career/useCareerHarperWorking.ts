import { useOptionalCareerChatPanelContext } from "@/components/career/CareerChatPanelContext";
import { useCareerOpenForms } from "./useCareerOpenForms";

/**
 * True while Harper is working for this conversation: a message being admitted, a reply being written, or work it
 * runs in the background. A reply that runs on the server leaves the chat's own `chatPending` false (the work
 * status carries it), so this reads both. False outside a chat (no conversation to work for).
 */
export function useCareerHarperWorking() {
  const chat = useOptionalCareerChatPanelContext();
  const work = useCareerOpenForms(chat?.conversationId ?? null).data;
  return Boolean(
    chat?.chatPending ||
      chat?.chatAdmissionPending ||
      chat?.assistantTyping ||
      chat?.canStopChat ||
      work?.activities?.length ||
      work?.background?.some((item) => item.status === "running")
  );
}
