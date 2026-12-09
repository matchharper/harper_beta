import { CalendarClock, Clock3, FileQuestion } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import { useCareerMobileHistoryOpportunities } from "@/hooks/career/useCareerMobileHistoryOpportunities";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatCareerMeetingDateTimeRange } from "@/lib/career/meetingDisplay";
import { useOptionalCareerChatPanelContext } from "../CareerChatPanelContext";
import { useCareerHistoryContext } from "../CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import {
  applicationName,
  careerApplicationsOf,
  statusLine,
} from "../chat/CareerApplicationProgressPanel";
import { careerFormSeenKey, useCareerFormPanel } from "../chat/CareerFormPanel";
import { getExternalOpportunityApplyLabel } from "../history/hiringPost";
import {
  getOpportunityDeadlineLabel,
  isCareerHistoryOpportunityExpired,
} from "../history/opportunityPostingStatus";
import { getMyOpportunityTabs } from "../history/savedOpportunityStatus";
import type { CareerHistoryOpportunity } from "../types";

type MineTab = "saved" | "applied" | "hidden";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A saved opportunity closing within this many days is something to act on now. */
const DEADLINE_SOON_DAYS = 7;

type Turn = {
  key: string;
  icon: ReactNode;
  title: string;
  detail: string | null;
  critical?: boolean;
  action: { label: string; onSelect: () => void } | null;
  onOpen?: () => void;
};

/**
 * Theme B's 진행 상황: what waits on the person first (an application asking something, a meeting, a saved posting
 * about to close), then 저장 · 지원·연결 · 종료 as three tiles that pick the list below.
 */
export default function CareerDotsProgressBoard({
  activeTab,
  counts,
  onApply,
  onOpenDetail,
  onSelect,
}: {
  activeTab: MineTab | "new" | "archived";
  counts?: { saved?: number; applied: number; hidden: number };
  onApply?: (item: CareerHistoryOpportunity) => unknown;
  onOpenDetail?: (item: CareerHistoryOpportunity) => unknown;
  onSelect: (tab: MineTab) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const navigation = useCareerWorkspaceNavigation();
  const chat = useOptionalCareerChatPanelContext();
  const formPanel = useCareerFormPanel();
  const history = useCareerHistoryContext();
  const historyArgs = {
    historyUpdateError: history.historyUpdateError,
    historyLoading: history.historyLoading,
    historyOpportunities: history.historyOpportunities,
    historyOpportunityCounts: history.historyOpportunityCounts,
    onLoadMoreHistoryOpportunities: history.onLoadMoreHistoryOpportunities,
    onLoadSavedStageHistoryOpportunityPages: history.onLoadSavedStageHistoryOpportunityPages,
    getHistoryOpportunityPageFilterState: history.getHistoryOpportunityPageFilterState,
  };
  // The list below already loads the tab it shows; these load the other one's first page.
  const saved = useCareerMobileHistoryOpportunities({
    ...historyArgs,
    activeTab: "saved",
    enabled: activeTab !== "saved",
  });
  const progress = useCareerMobileHistoryOpportunities({
    ...historyArgs,
    activeTab: "applied",
    enabled: activeTab !== "applied",
  });
  const work = useCareerOpenForms(chat?.conversationId ?? null);
  const applications = careerApplicationsOf(work.data);
  const openForms = work.data?.forms ?? [];
  // Deadlines and meetings are read against the time the board opened.
  const [now] = useState(() => Date.now());

  const openChat = () => navigation?.openChat();
  const answer = (formId: number) => {
    const form = openForms.find((item) => item.formId === formId);
    if (formPanel && form) {
      formPanel.open({
        formIds: [formId],
        grouped: false,
        openedFor: [careerFormSeenKey(chat?.user?.id, form)],
      });
      return;
    }
    openChat();
  };

  const asked: Turn[] = applications
    .filter((app) => app.status === "needs_you")
    .map((app) => {
      const line = statusLine(app, now, t, locale === "en" ? "en" : "ko");
      const formId = app.action?.kind === "answer_form" ? app.action.formId : null;
      return {
        key: `application:${app.id}`,
        icon: <FileQuestion aria-hidden />,
        title: applicationName(app, t),
        detail: line.text,
        critical: line.critical,
        action:
          formId !== null && openForms.some((form) => form.formId === formId)
            ? { label: t("career.dots.progress.answer", "답하기"), onSelect: () => answer(formId) }
            : { label: t("career.dots.progress.see_in_chat", "채팅에서 보기"), onSelect: openChat },
      };
    });
  const meetings: Turn[] = [...progress.opportunities, ...saved.opportunities]
    .filter((item) => item.upcomingMeeting && Date.parse(item.upcomingMeeting.startAt) >= now - DAY_MS)
    .sort(
      (left, right) =>
        Date.parse(left.upcomingMeeting?.startAt ?? "") - Date.parse(right.upcomingMeeting?.startAt ?? "")
    )
    .map((item) => ({
      key: `meeting:${item.id}`,
      icon: <CalendarClock aria-hidden />,
      title: `${item.companyName} · ${item.upcomingMeeting?.title?.trim() || item.title}`,
      detail: item.upcomingMeeting
        ? formatCareerMeetingDateTimeRange({ ...item.upcomingMeeting, locale: locale === "en" ? "en" : "ko" })
        : null,
      action: null,
      onOpen: onOpenDetail ? () => onOpenDetail(item) : undefined,
    }));
  const closing: Turn[] = saved.opportunities
    .filter((item) => {
      if (!item.expiresAt || isCareerHistoryOpportunityExpired(item)) return false;
      return Date.parse(item.expiresAt) - now <= DEADLINE_SOON_DAYS * DAY_MS;
    })
    .sort((left, right) => Date.parse(left.expiresAt ?? "") - Date.parse(right.expiresAt ?? ""))
    .map((item) => ({
      key: `deadline:${item.id}`,
      icon: <Clock3 aria-hidden />,
      title: `${item.companyName} · ${item.title}`,
      detail: getOpportunityDeadlineLabel(item, locale, t),
      critical: Date.parse(item.expiresAt ?? "") - now <= 2 * DAY_MS,
      action: onApply
        ? { label: getExternalOpportunityApplyLabel(item, t), onSelect: () => onApply(item) }
        : null,
      onOpen: onOpenDetail ? () => onOpenDetail(item) : undefined,
    }));
  const turns = [...asked, ...meetings, ...closing];

  const tabs = getMyOpportunityTabs(t);
  const tileLabel = (id: MineTab, label: string) =>
    // "진행 상황 › 진행중" says the same thing twice; this group holds applied, connected and offer.
    id === "applied" ? t("career.dots.opportunities.applied_or_connected", "지원·연결") : label;
  const tileNote = (id: MineTab) =>
    id === "saved" && closing.length
      ? t("career.dots.progress.closing_count", "곧 마감 {count}", { values: { count: closing.length } })
      : id === "applied" && meetings.length
        ? t("career.dots.progress.meeting_count", "일정 {count}", { values: { count: meetings.length } })
        : null;
  const selectedIndex = tabs.findIndex(({ id }) => id === activeTab);
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(Math.max(selectedIndex, 0) + step + tabs.length) % tabs.length];
    onSelect(next.id);
    requestAnimationFrame(() =>
      event.currentTarget
        .querySelector<HTMLElement>(`[data-tab="${next.id}"]`)
        ?.focus()
    );
  };

  return (
    <div className="career-dots-progress">
      {turns.length ? (
        <section className="career-dots-turns" aria-labelledby="career-dots-turns-title">
          <h2 id="career-dots-turns-title">
            {t("career.dots.progress.your_turn", "내 차례")}
            <span className="career-dots-count">{turns.length.toLocaleString()}</span>
          </h2>
          <ul>
            {turns.map((turn) => (
              <li key={turn.key} className="career-dots-turn">
                <span className="career-dots-turn-icon">{turn.icon}</span>
                {turn.onOpen ? (
                  <BareButton type="button" className="career-dots-turn-text" onClick={turn.onOpen}>
                    <span className="career-dots-turn-title">{turn.title}</span>
                    {turn.detail ? (
                      <span className="career-dots-turn-detail" data-critical={turn.critical || undefined}>
                        {turn.detail}
                      </span>
                    ) : null}
                  </BareButton>
                ) : (
                  <span className="career-dots-turn-text">
                    <span className="career-dots-turn-title">{turn.title}</span>
                    {turn.detail ? (
                      <span className="career-dots-turn-detail" data-critical={turn.critical || undefined}>
                        {turn.detail}
                      </span>
                    ) : null}
                  </span>
                )}
                {turn.action ? (
                  <BareButton
                    type="button"
                    className="career-dots-button"
                    data-variant="primary"
                    onClick={turn.action.onSelect}
                  >
                    {turn.action.label}
                  </BareButton>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div
        className="career-dots-board"
        role="tablist"
        aria-label={t("career.dots.opportunities.mine", "진행 상황")}
        onKeyDown={handleKeyDown}
      >
        {tabs.map(({ id, label }) => {
          const selected = id === activeTab;
          const count = counts?.[id];
          const note = tileNote(id);
          return (
            <BareButton
              key={id}
              type="button"
              role="tab"
              data-tab={id}
              data-neutral-tab=""
              aria-selected={selected}
              tabIndex={selected || (selectedIndex < 0 && id === "saved") ? 0 : -1}
              className="career-dots-board-tile"
              onClick={() => onSelect(id)}
            >
              <span className="career-dots-board-label">{tileLabel(id, label)}</span>
              <span className="career-dots-board-count">
                {count === undefined ? "–" : count.toLocaleString()}
              </span>
              <span className="career-dots-board-note">{note}</span>
            </BareButton>
          );
        })}
      </div>
    </div>
  );
}
