import { useCareerChatActions } from "@/components/career/CareerChatPanelContext";
import { useCareerComposerReply } from "@/components/career/CareerComposerReplyContext";
import { useCareerDotsSkin } from "@/components/career/dots/CareerDotsSkin";
import type { CareerHistoryOpportunity } from "@/components/career/types";
import { MuteButton } from "@/components/ui/button";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { isCompanyOpportunity } from "./hiringPost";

/**
 * Asking Harper about one opportunity: send "tell me more" now, or open the chat with it @-mentioned. On a company's
 * page, or for a company recommended itself, it is about the company. In theme B the question is a reply about the
 * opportunity: it sits above an empty input and goes with the message as its mention.
 */
export function useOpportunityAsk(item: CareerHistoryOpportunity, aboutCompany = false) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  // The chat's actions, not the whole chat context: that changes with every streamed word, and this is on every card.
  const { onPrepareChatDraft, onSendChatMessage } = useCareerChatActions();
  const dotsSkin = useCareerDotsSkin();
  const { setReplyTarget } = useCareerComposerReply();
  const company = aboutCompany || isCompanyOpportunity(item);
  // The @-mention reads as part of the sentence: the company's name when the question is about the company.
  const mention = {
    label: company || item.title === item.companyName
      ? item.companyName
      : `${item.companyName} · ${item.title}`,
    roleId: item.roleId,
    ...(isCompanyOpportunity(item) ? { targetKind: "company" as const } : {}),
  };
  const metadata = {
    roleId: item.roleId,
    ...(item.companyDbId != null ? { companyId: item.companyDbId } : {}),
  };

  const learnMoreLabel = company
    ? t("career.history.job_actions.learn_more_company", "이 회사에 대해서 더 알아보기")
    : t("career.history.job_actions.learn_more", "이 기회에 대해서 더 알아보기");

  const learnMore = () => {
    logCareerEvent("click_history_role_action_learn_more", { ...metadata, about: company ? "company" : "opportunity" });
    void onSendChatMessage({
      text: t("career.history.job_actions.learn_more_message", "{opportunity}에 대해서 더 알려줘.", {
        values: { opportunity: mention.label },
      }),
      opportunityMentions: [mention],
      viewedRoleId: item.roleId,
    });
  };

  const ask = () => {
    if (!onPrepareChatDraft) return false;
    logCareerEvent("click_history_role_action_ask", metadata);
    if (dotsSkin) {
      setReplyTarget({ kind: "opportunity", mention });
      return true;
    }
    onPrepareChatDraft({ opportunityMention: mention, text: `${mention.label} ` });
    return true;
  };

  return { ask, canAsk: Boolean(onPrepareChatDraft), learnMore, learnMoreLabel };
}

export function OpportunityLearnMoreButton({
  aboutCompany = false,
  className,
  item,
  onSent,
}: {
  aboutCompany?: boolean;
  className?: string;
  item: CareerHistoryOpportunity;
  onSent?: () => void;
}) {
  const { learnMore, learnMoreLabel } = useOpportunityAsk(item, aboutCompany);
  return (
    <MuteButton
      type="button"
      variant="dark"
      size="sm"
      className={cn("shrink-0 whitespace-nowrap", className)}
      onClick={() => {
        learnMore();
        onSent?.();
      }}
    >
      {learnMoreLabel}
    </MuteButton>
  );
}

/** Mobile details have no composer: both ways to ask Harper sit fixed at the bottom right. */
export function CareerMobileOpportunityAskBar({
  item,
  onOpenChat,
}: {
  item: CareerHistoryOpportunity;
  onOpenChat: () => void;
}) {
  const t = useCareerT();
  const { ask, canAsk } = useOpportunityAsk(item);
  return (
    <div
      data-career-mobile-ask-bar
      className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex items-center gap-2 md:hidden"
    >
      <OpportunityLearnMoreButton item={item} onSent={onOpenChat} />
      <MuteButton
        type="button"
        variant="glass"
        size="sm"
        className="shrink-0 whitespace-nowrap"
        disabled={!canAsk}
        onClick={() => {
          if (ask()) onOpenChat();
        }}
      >
        {t("career.history.job_actions.ask", "질문하기")}
      </MuteButton>
    </div>
  );
}
