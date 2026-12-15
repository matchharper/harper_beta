import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCareerMobileHistoryOpportunities } from "@/hooks/career/useCareerMobileHistoryOpportunities";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatRelativeTime } from "@/lib/utils";
import { AnimatePresence } from "motion/react";
import { useBrowserSessionOpener } from "../BrowserSessionDock";
import { useOptionalCareerChatPanelContext } from "../CareerChatPanelContext";
import { useCareerHistoryContext } from "../CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import { careerApplicationsOf } from "../chat/CareerApplicationProgressPanel";
import { careerFormSeenKey, useCareerFormPanel } from "../chat/CareerFormPanel";
import { isCompanyOpportunity } from "../history/hiringPost";
import type { CareerHistoryOpportunity } from "../types";
import {
  DotsKeptOpportunityMenu,
  type DotsKeptOpportunityActions,
} from "./opportunities/DotsKeptOpportunityMenu";
import { DotsProgressItem } from "./opportunities/DotsProgressItem";
import { getDotsForwardLabel, getDotsStageLabel } from "./opportunities/labels";
import {
  getLatestMemo,
  getOpportunityFacts,
  getOpportunityWhy,
} from "./opportunities/opportunityCardText";
import { getCardDeadline } from "./opportunities/opportunityFacts";
import { describeProgressRow } from "./opportunities/progressRowText";
import {
  buildProgressSections,
  getProgressRowStatus,
  getProgressStage,
  PROGRESS_STAGES,
  type ProgressNextAction,
  type ProgressRow,
  type ProgressStage,
} from "./opportunities/progressStatus";

type Props = DotsKeptOpportunityActions & {
  pendingOpportunityIds?: ReadonlySet<string>;
  /** Moves an opportunity forward: the apply dialog for a posting, the acceptance for one that came through Harper. */
  onForward: (item: CareerHistoryOpportunity) => unknown;
  onOpenDetail: (item: CareerHistoryOpportunity) => unknown;
  /** Opens the page of a role Harper is applying to when the lists here have not loaded it. */
  onOpenRole: (roleId: string) => unknown;
  onOpenRecommended: () => void;
  /** The stage the list is filtered to; "all" shows every stage. */
  stage: ProgressStage | "all";
  onStageChange: (stage: ProgressStage | "all") => void;
};

/** While Harper works on an application its line counts minutes ("3분째"); the page follows every half minute. */
function useNow(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

/**
 * Theme B's 진행 상황: every opportunity the person kept, as a pipeline and a feed. At the top, how many sit at each
 * stage (저장함 › 지원함 › 진행 중, then 완료 without a count), each stage a filter; what ended is in 보관. Below, the
 * opportunities as items of the same feed as 추천: what asks something of the person now first (확인이 필요해요:
 * answer Harper, a meeting, a saved posting about to close), then Harper's applications in the making, then the
 * rest (전체) from the furthest along. Each item shows a tag with where it stands now and what is happening,
 * with the facts of 추천, the person's latest memo and Harper's reason to tell one from another.
 */
export default function CareerDotsProgressBoard({
  pendingOpportunityIds,
  onForward,
  onOpenDetail,
  onOpenRole,
  onOpenRecommended,
  stage,
  onStageChange,
  ...menuActions
}: Props) {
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
    onLoadSavedStageHistoryOpportunityPages:
      history.onLoadSavedStageHistoryOpportunityPages,
    getHistoryOpportunityPageFilterState:
      history.getHistoryOpportunityPageFilterState,
  };
  const saved = useCareerMobileHistoryOpportunities({
    ...historyArgs,
    activeTab: "saved",
  });
  const applied = useCareerMobileHistoryOpportunities({
    ...historyArgs,
    activeTab: "applied",
  });
  const work = useCareerOpenForms(chat?.conversationId ?? null);
  const applications = useMemo(
    () => careerApplicationsOf(work.data),
    [work.data]
  );
  const openForms = work.data?.forms ?? [];
  const now = useNow(
    applications.some(
      (app) => app.status === "running" || app.status === "needs_you"
    )
  );

  const sections = useMemo(() => {
    // An application's opportunity may sit in a list this page does not load (one still among the recommendations,
    // say): whatever the session already holds gives its row a logo and a page to open.
    const listed = [...applied.opportunities, ...saved.opportunities];
    const applying = new Map(applications.map((app) => [app.id, app]));
    const elsewhere = history.historyOpportunities.filter((item) => {
      const application = applying.get(item.roleId) ?? applying.get(item.id);
      return (
        application !== undefined &&
        !listed.some((other) => other.id === item.id) &&
        getProgressRowStatus({ item: null, application, now }) !== null
      );
    });
    return buildProgressSections({
      items: [...listed, ...elsewhere],
      applications,
      now,
    });
  }, [
    applications,
    applied.opportunities,
    history.historyOpportunities,
    now,
    saved.opportunities,
  ]);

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

  const counts = history.historyOpportunityCounts;

  // What asks something of the person first, then Harper's applications in the making, then the rest from the
  // furthest along. Within a stage the sections' own order (newest first) holds.
  const rows = useMemo(() => {
    const staged = (list: ProgressRow[]) =>
      list.map((row) => ({ row, stage: getProgressStage(row) }));
    const furthestFirst = [...sections.applied, ...sections.saved]
      .map((row) => ({ row, stage: getProgressStage(row) }))
      .sort(
        (a, b) =>
          PROGRESS_STAGES.indexOf(b.stage) - PROGRESS_STAGES.indexOf(a.stage)
      );
    return [
      ...staged(sections.needs_you),
      ...staged(sections.preparing),
      ...furthestFirst,
    ];
  }, [sections]);
  // A stage's count is what this page shows in it, or the server's count while its list has more to load.
  const stageCount = (key: ProgressStage) => {
    const loaded = rows.filter((entry) => entry.stage === key).length;
    const more = key === "saved" ? saved.hasMore : applied.hasMore;
    return more ? Math.max(loaded, counts.savedStages[key] ?? 0) : loaded;
  };
  const shown =
    stage === "all" ? rows : rows.filter((entry) => entry.stage === stage);
  // 더 보기 only where the list behind the shown stage has more: 저장함 is one list, the later stages another.
  const savedMore = saved.hasMore && (stage === "all" || stage === "saved");
  const appliedMore = applied.hasMore && stage !== "saved";
  const needsYou = shown.filter(
    (entry) => entry.row.state.section === "needs_you"
  );
  const rest = shown.filter((entry) => entry.row.state.section !== "needs_you");

  const renderRow = ({ row, stage: rowStage }: (typeof rows)[number]) => {
    const { item, application, state } = row;
    const text = describeProgressRow(row, { t, locale, now });
    const pending = Boolean(item && pendingOpportunityIds?.has(item.id));
    const open = item
      ? () => void onOpenDetail(item)
      : application && application.kind !== "opportunity"
        ? () => void onOpenRole(application.id)
        : undefined;
    const companyOpportunity = item ? isCompanyOpportunity(item) : false;
    const preparingNow =
      state.status === "application" &&
      application !== null &&
      (application.status === "running" ||
        application.status === "waiting" ||
        application.status === "needs_you");
    const movedAt =
      application?.updatedAt ??
      (state.status === "meeting" || state.status === "closing"
        ? null
        : state.at) ??
      item?.feedbackAt ??
      item?.recommendedAt ??
      null;
    const deadline =
      state.status === "saved" && item
        ? getCardDeadline(item, locale, t, now)
        : null;
    const body =
      state.status === "application"
        ? text.status
        : state.status === "meeting" ||
            state.status === "harper_submitted" ||
            state.status === "marked_applied"
          ? [text.status, text.fact].filter(Boolean).join(" · ")
          : state.status === "closing"
            ? text.status
            : null;
    const bodyTone = text.critical
      ? "critical"
      : state.section === "needs_you"
        ? "attention"
        : null;
    return (
      <DotsProgressItem
        key={row.key}
        opportunityId={item?.id}
        item={item}
        logoUrl={item?.companyLogoUrl ?? null}
        title={
          item
            ? companyOpportunity || !item.title.trim()
              ? item.companyName
              : item.title
            : text.name
        }
        company={item && !companyOpportunity ? item.companyName : null}
        deadline={deadline}
        facts={item ? getOpportunityFacts(item, locale, t) : []}
        memo={item ? getLatestMemo(item) : null}
        why={item ? getOpportunityWhy(item) : null}
        movedAgo={formatRelativeTime(movedAt, locale)}
        stage={rowStage}
        preparing={preparingNow ? { step: state.step?.number ?? null } : null}
        tone={state.tone}
        live={text.live}
        body={body}
        bodyTone={bodyTone}
        onOpen={open}
        action={
          state.next ? (
            <RowAction
              next={state.next}
              pending={pending}
              applyLabel={item ? getDotsForwardLabel(item, t) : ""}
              onAnswer={answer}
              onOpenChat={openChat}
              onApply={() => (item ? void onForward(item) : undefined)}
            />
          ) : null
        }
        menu={
          item ? (
            <DotsKeptOpportunityMenu
              item={item}
              pending={pending}
              {...menuActions}
            />
          ) : null
        }
      />
    );
  };

  const loading =
    history.historyLoading || saved.isLoading || applied.isLoading;

  if (!rows.length && loading) {
    return (
      <div className="career-dots-progress" aria-busy="true">
        {/* Items still loading take the items' own shape: a logo, a title, a line and the track. */}
        <div className="career-dots-rows-loading">
          {[0, 1, 2].map((index) => (
            <div key={index} className="career-dots-opp">
              <Skeleton className="size-11 shrink-0 rounded-[12px]" />
              <div className="grid flex-1 gap-2.5 pt-1">
                <Skeleton className="h-4 w-1/2 rounded-full" />
                <Skeleton className="h-3.5 w-1/4 rounded-full" />
                <Skeleton className="h-3.5 w-2/3 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!rows.length) {
    return (
      <div className="career-dots-progress">
        <section className="career-dots-opp-empty">
          <HarperFace state="idle" size={56} />
          <h2>
            {t(
              "career.dots.progress.empty",
              "저장하거나 지원한 기회가 아직 없어요"
            )}
          </h2>
          <BareButton
            type="button"
            className="career-dots-button"
            data-variant="primary"
            onClick={onOpenRecommended}
          >
            {t("career.dots.progress.open_recommended", "추천 보기")}
          </BareButton>
        </section>
      </div>
    );
  }

  return (
    <div className="career-dots-progress">
      {/* The pipeline at a glance: how many opportunities sit at each stage. A stage filters the list below. */}
      <nav
        className="career-dots-stages"
        aria-label={t("career.dots.progress.stages", "단계별로 보기")}
      >
        <ol>
          {PROGRESS_STAGES.map((key) => (
            <li key={key}>
              <BareButton
                type="button"
                className="career-dots-stage"
                data-final={key === "offer" || undefined}
                aria-pressed={stage === key}
                onClick={() => onStageChange(stage === key ? "all" : key)}
              >
                {/* 완료 is where the pipeline ends: its name alone, in the middle of the tile. */}
                {key === "offer" ? null : (
                  <span className="career-dots-stage-count">
                    {stageCount(key).toLocaleString()}
                  </span>
                )}
                <span className="career-dots-stage-label">
                  {getDotsStageLabel(key, t)}
                </span>
              </BareButton>
            </li>
          ))}
        </ol>
      </nav>
      {needsYou.length ? (
        <DotsFeedSection
          id="career-dots-progress-needs-you"
          title={t("career.dots.progress.needs_you", "확인이 필요해요")}
          count={needsYou.length}
        >
          {needsYou.map(renderRow)}
        </DotsFeedSection>
      ) : null}
      {rest.length ? (
        <DotsFeedSection
          id="career-dots-progress-rest"
          title={
            needsYou.length
              ? t("career.dots.progress.all", "전체")
              : undefined
          }
        >
          {rest.map(renderRow)}
        </DotsFeedSection>
      ) : null}
      {!shown.length ? (
        <p className="career-dots-opp-quiet-line">
          {t(
            "career.dots.progress.stage_empty",
            "이 단계에 있는 기회가 없어요."
          )}
        </p>
      ) : null}
      {savedMore || appliedMore ? (
        <MoreRows
          loading={saved.isLoading || applied.isLoading}
          onLoadMore={() => {
            if (savedMore) saved.loadMore();
            if (appliedMore) applied.loadMore();
          }}
        />
      ) : null}
    </div>
  );
}

/** Items of the feed under an optional small heading with its count. */
function DotsFeedSection({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title?: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section
      className="career-dots-row-section"
      aria-labelledby={title ? id : undefined}
    >
      {title ? (
        <h2 id={id} className="career-dots-row-heading">
          {title}
          {count !== undefined ? (
            <span className="career-dots-count">{count.toLocaleString()}</span>
          ) : null}
        </h2>
      ) : null}
      <ul className="career-dots-opp-list">
        <AnimatePresence initial={false}>{children}</AnimatePresence>
      </ul>
    </section>
  );
}

/** The thing to do next on an item, in black. */
function RowAction({
  next,
  pending,
  applyLabel,
  onAnswer,
  onOpenChat,
  onApply,
}: {
  next: ProgressNextAction;
  pending: boolean;
  applyLabel: string;
  onAnswer: (formId: number) => void;
  onOpenChat: () => void;
  onApply: () => void;
}) {
  const t = useCareerT();
  // Harper's browser shows in the chat beside this page; opening the chat brings it into view.
  const openBrowser = useBrowserSessionOpener(
    next.kind === "open_browser" ? next.sessionId : null
  );
  const button = (label: ReactNode, onClick: () => void) => (
    <BareButton
      type="button"
      className="career-dots-button"
      data-size="sm"
      data-variant="primary"
      disabled={pending}
      onClick={onClick}
    >
      {label}
    </BareButton>
  );
  switch (next.kind) {
    case "answer_form":
      return button(t("career.dots.progress.answer", "답하기"), () =>
        onAnswer(next.formId)
      );
    case "open_browser":
      return button(
        t("career.dots.progress.open_browser", "브라우저 열기"),
        () => {
          onOpenChat();
          openBrowser?.();
        }
      );
    case "reply_in_chat":
      return button(
        t("career.dots.progress.reply_in_chat", "채팅에서 답하기"),
        onOpenChat
      );
    case "see_chat":
      return button(
        t("career.dots.progress.see_in_chat", "채팅에서 보기"),
        onOpenChat
      );
    case "apply":
      return button(applyLabel, onApply);
  }
}

function MoreRows({
  loading,
  onLoadMore,
}: {
  loading: boolean;
  onLoadMore: () => void;
}) {
  const t = useCareerT();
  return (
    <div className="career-dots-load-more">
      <BareButton
        type="button"
        className="career-dots-button"
        data-variant="ghost"
        disabled={loading}
        onClick={onLoadMore}
      >
        {loading ? <Loader2 aria-hidden className="animate-spin" /> : null}
        {t("career.dots.opportunities.more", "더 보기")}
      </BareButton>
    </div>
  );
}
