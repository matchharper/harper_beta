import { useCareerChatActions } from "@/components/career/CareerChatPanelContext";
import { useCareerComposerReply } from "@/components/career/CareerComposerReplyContext";
import type { CareerHistoryOpportunity } from "@/components/career/types";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { isCompanyOpportunity } from "./hiringPost";

/**
 * Asking Harper about one opportunity, or about the company when a company itself was recommended: the question is a
 * reply about it, which sits above an empty input and goes with the message as its mention.
 */
export function useOpportunityAsk(item: CareerHistoryOpportunity) {
  const logCareerEvent = useCareerLogEvent();
  // The chat's actions, not the whole chat context: that changes with every streamed word, and this is on every card.
  const { onPrepareChatDraft } = useCareerChatActions();
  const { setReplyTarget } = useCareerComposerReply();
  const company = isCompanyOpportunity(item);
  // The @-mention reads as part of the sentence: the company's name when the question is about the company.
  const mention = {
    label: company || item.title === item.companyName
      ? item.companyName
      : `${item.companyName} · ${item.title}`,
    roleId: item.roleId,
    ...(company ? { targetKind: "company" as const } : {}),
  };
  const metadata = {
    roleId: item.roleId,
    ...(item.companyDbId != null ? { companyId: item.companyDbId } : {}),
  };

  const ask = () => {
    if (!onPrepareChatDraft) return false;
    logCareerEvent("click_history_role_action_ask", metadata);
    setReplyTarget({ kind: "opportunity", mention });
    return true;
  };

  return { ask, canAsk: Boolean(onPrepareChatDraft) };
}
