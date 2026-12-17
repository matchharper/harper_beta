import React, { useCallback, useRef, useState } from "react";
import { MuteButton, type MuteButtonProps } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import {
  useCareerChatPanelLatest,
  useCareerConversationId,
  useOptionalCareerChatSession,
} from "../CareerChatPanelContext";
import type { CareerHistoryOpportunity } from "../types";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";

type ApplyWithHarperOptions = {
  onOpenChat?: () => void;
  /** Keeps the opportunity in 저장함. Runs alongside the request, which does not read it. */
  save?: () => unknown;
  /** The chat message to send; {opportunity} is replaced with the role label. */
  requestText?: (opportunity: string) => string;
  source: "application_modal" | "role_detail" | "opportunity_card";
};

export const canApplyWithHarper = (item: CareerHistoryOpportunity) =>
  !(
    item.isInternal ||
    item.sourceType === "internal" ||
    item.savedStage === "connected" ||
    item.savedStage === "offer" ||
    item.savedStage === "closed" ||
    item.status === "ended" ||
    item.status === "deleted"
  );

/** Sends the opportunity to Harper in chat as the user's request. */
export function useApplyWithHarper() {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  // Subscribed only to what decides whether it can send; the rest of the chat is read when pressed, so the lists that
  // hold this do not re-render with every streamed word.
  const session = useOptionalCareerChatSession();
  const conversationId = useCareerConversationId();
  const latestChat = useCareerChatPanelLatest();
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const unavailable =
    !session ||
    !session.user ||
    !conversationId ||
    !session.isOnboardingDone ||
    session.stage === "profile" ||
    session.sessionPending ||
    session.profilePending;

  const start = useCallback(
    async (
      item: CareerHistoryOpportunity,
      { save, onOpenChat, requestText, source }: ApplyWithHarperOptions
    ) => {
      const chat = latestChat.current;
      if (!chat || unavailable || sendingRef.current || !canApplyWithHarper(item)) return;
      logCareerEvent("click_apply_with_harper", {
        roleId: item.roleId,
        opportunityId: item.id,
        source,
      });
      sendingRef.current = true;
      setSending(true);
      // A failed save shows its own error; the request to Harper stands either way.
      const saved = Promise.resolve()
        .then(save)
        .catch(() => undefined);
      try {
        const opportunity = {
          label: item.title === item.companyName ? item.companyName : `${item.companyName} · ${item.title}`,
          roleId: item.roleId,
          ...(item.targetKind === "company" ? { targetKind: "company" as const } : {}),
        };
        const sent = chat.onSendChatMessage({
          text: requestText
            ? requestText(opportunity.label)
            : t(
                "career.history.apply_with_harper.mention_request",
                "{opportunity}에 지원할게.",
                { values: { opportunity: opportunity.label } }
              ),
          opportunityMentions: [opportunity],
          applyRequest: true,
        });
        // Show the chat as soon as the request starts, while the reply streams.
        onOpenChat?.();
        await Promise.all([sent, saved]);
      } catch {
        // The shared chat handler displays the request error and allows a retry.
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [latestChat, logCareerEvent, t, unavailable]
  );

  return { start, sending, unavailable };
}

export default function ApplyWithHarperButton({
  item,
  onOpenChat,
  pending = false,
  className = "mt-8",
  size,
  children = "Apply with Harper",
  save,
  requestText,
}: {
  item: CareerHistoryOpportunity;
  onOpenChat?: () => void;
  pending?: boolean;
  className?: string;
  size?: MuteButtonProps["size"];
  children?: React.ReactNode;
  save?: () => unknown;
  /** The chat message to send; {opportunity} is replaced with the role label. */
  requestText?: (opportunity: string) => string;
}) {
  const { start, sending, unavailable } = useApplyWithHarper();
  if (!canApplyWithHarper(item)) return null;

  return (
    <MuteButton
      className={className}
      size={size}
      variant="primary"
      disabled={pending || unavailable}
      pending={sending}
      onClick={() =>
        void start(item, {
          save,
          onOpenChat,
          requestText,
          source: save ? "application_modal" : "role_detail",
        })
      }
    >
      {children}
    </MuteButton>
  );
}
