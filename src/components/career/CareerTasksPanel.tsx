"use client";

import { memo, useEffect, useState } from "react";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { useCareerActionItems } from "@/hooks/career/useCareerActionItems";
import { MuteButton } from "@/components/ui/button";
import { useCareerSidebarContext } from "./CareerSidebarContext";
import {
  useCareerChatActivityContext,
  useCareerChatPanelContext,
  useOptionalCareerChatSession,
  useOptionalCareerChatActions,
} from "./CareerChatPanelContext";
import CareerHomePanel from "./CareerHomePanel";
import CareerInitialOpportunitySearchStatus, {
  useInitialOpportunitySearchStatus,
} from "./CareerInitialOpportunitySearchStatus";
import CareerHomeDevControls from "./CareerHomeDevControls";
import CareerPersonaReport from "./CareerPersonaReport";
import { CareerActionItemsPanel } from "./CareerActionItemsPanel";
import { CareerContentSuggestionsPanel } from "./CareerContentSuggestionsPanel";
import { CareerExploreSection } from "./explore/CareerExploreSection";
import { CareerOpportunitySummary } from "./CareerOpportunitySummary";
import UpcomingAppointments from "./UpcomingAppointments";
import type { CareerComposerPendingAction } from "@/lib/career/pendingActions";

type CareerTasksPanelProps = {
  onOpenChat: () => void;
  onOpenChatAction: (action: CareerComposerPendingAction) => void;
  onOpenOpportunity: (
    roleId: string,
    historyTab: "new" | "saved",
    savedStage?: "connected" | "closed"
  ) => void;
  onOpenProfile: () => void;
  showTitle?: boolean;
};

function CareerNextStepsButton({ onOpenChat }: { onOpenChat: () => void }) {
  const t = useCareerT();
  const {
    user,
    conversationId,
    sessionPending,
    profilePending,
    chatAdmissionPending,
    chatPending,
    assistantTyping,
    inputMode,
    isOnboardingDone,
    stage,
    onSendChatMessage,
  } = useCareerChatPanelContext();
  const completed = isOnboardingDone || stage === "completed";

  return (
    <MuteButton
      className="mt-10 w-full"
      size="lg"
      variant="transparent"
      disabled={
        !user ||
        !conversationId ||
        sessionPending ||
        profilePending ||
        chatAdmissionPending ||
        inputMode === "call" ||
        (!completed && (stage === "profile" || chatPending || assistantTyping))
      }
      onClick={() => {
        onOpenChat();
        void onSendChatMessage({
          channel: "chat",
          text: t(
            "career.tasks.suggest_next_steps.message",
            "지금 하면 좋은 일을 알려주세요"
          ),
        });
      }}
    >
      {t("career.tasks.suggest_next_steps.label", "할 일을 알려주세요")}
    </MuteButton>
  );
}

const CareerTasksPanel = memo(function CareerTasksPanel({
  onOpenChat,
  onOpenChatAction,
}: CareerTasksPanelProps) {
  const t = useCareerT();
  const { locale } = useMessages();
  const { isOnboardingDone, opportunityRun, stage, workspaceDataLoading } =
    useCareerSidebarContext();
  const searchStatus = useInitialOpportunitySearchStatus(opportunityRun);
  const actions = useCareerActionItems();
  const { tasksOverride } = useCareerChatActivityContext();
  // The chat's actions, not the whole chat context, which changes with every streamed word.
  const openRole = useOptionalCareerChatActions()?.onOpenHistoryOpportunity;
  const userId = useOptionalCareerChatSession()?.user?.id;
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const completed = isOnboardingDone || stage === "completed";
  return (
    <div className="career-followups">
      <header className="career-followups-header">
        <div className="career-followups-date" suppressHydrationWarning>
          {now
            ? new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
                month: "long",
                day: "numeric",
                weekday: "long",
              }).format(now)
            : "\u00a0"}
          {now && (
            <>
              {" "}
              ·{" "}
              {new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
                hour: "numeric",
                minute: "2-digit",
              }).format(now)}
            </>
          )}
        </div>
        <h1>
          {t("career.sky.followups", "지금 할 일")}
          {!actions.isPending && !actions.isError && (
            <> {actions.data?.length ?? 0}</>
          )}
        </h1>
      </header>
      {completed ? (
        <>
          <CareerActionItemsPanel onOpenChatAction={onOpenChatAction} />
          {/* Events the user signed up for live here once Harper saves them. */}
          <div className="career-appointments">
            <UpcomingAppointments
              enabled={
                tasksOverride === undefined ||
                Boolean(tasksOverride.appointments?.length)
              }
              previewSchedules={tasksOverride?.appointments}
              onOpenRole={openRole}
            />
          </div>
          <CareerContentSuggestionsPanel />
        </>
      ) : !workspaceDataLoading ? (
        <CareerHomePanel variant="onboarding" onOpenChat={onOpenChat} />
      ) : null}
      {/* 할 일을 알려주세요 버튼은 잠시 감춰 둔다. */}
      {/* <CareerNextStepsButton onOpenChat={onOpenChat} /> */}
      {completed && searchStatus && (
        <CareerInitialOpportunitySearchStatus status={searchStatus} variant="home" />
      )}
      {completed && <CareerOpportunitySummary />}
      {/* 둘러보기 reads its cards in the screen's language (career_explore_cards and their translations). */}
      {completed && <CareerExploreSection onOpenChat={onOpenChat} />}
      {tasksOverride === undefined && (
        <CareerHomeDevControls onOpenChat={onOpenChat} />
      )}
      {process.env.NODE_ENV !== "production" &&
        tasksOverride === undefined &&
        userId && <CareerPersonaReport userId={userId} />}
    </div>
  );
});
export default CareerTasksPanel;
