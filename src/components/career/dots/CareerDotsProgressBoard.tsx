import { useEffect, useMemo, useState, type ReactNode } from "react";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCareerMobileHistoryOpportunities } from "@/hooks/career/useCareerMobileHistoryOpportunities";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { cn, formatRelativeTime } from "@/lib/utils";
import { AnimatePresence } from "motion/react";
import { useBrowserSessionOpener } from "../BrowserSessionDock";
import { useCareerConversationId, useOptionalCareerChatSession } from "../CareerChatPanelContext";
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
import { DotsSegment, DotsButton } from "./CareerDotsControls";
import { DotsProgressItem } from "./opportunities/DotsProgressItem";
import { getDotsForwardLabel, getDotsStageLabel, type DotsStage } from "./opportunities/labels";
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
  isProgressPostingExpired,
  PROGRESS_STAGES,
  type ProgressNextAction,
  type ProgressRow,
  type ProgressStage,
} from "./opportunities/progressStatus";
import { DOTS_TEXT } from "./DotsText";
import {
  DOTS_FEED_ITEM,
  DOTS_PROGRESS_PAGE,
  DOTS_QUIET_LINE,
  DotsEmpty,
  DotsListSection,
  DotsLoadMore,
} from "./opportunities/DotsFeed";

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
 * stage (저장함 › 지원함 › 진행 중, then 완료 without a count), each stage a filter. 완료 holds what is over, in two
 * tabs: 종료 (an offer, and what ended or was put away) and 만료된 공고 (saved postings that closed). Below, the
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
  // Not the whole chat context, which changes with every streamed word.
  const conversationId = useCareerConversationId();
  const userId = useOptionalCareerChatSession()?.user?.id;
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
  // 완료 › 종료 lists what the person marked 종료 or put away; read once 완료 is opened.
  const ended = useCareerMobileHistoryOpportunities({
    ...historyArgs,
    enabled: stage === "offer",
    activeTab: "hidden",
  });
  const [doneTab, setDoneTab] = useState<"ended" | "expired">("ended");
  const work = useCareerOpenForms(conversationId);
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
        openedFor: [careerFormSeenKey(userId, form)],
      });
      return;
    }
    openChat();
  };

  const counts = history.historyOpportunityCounts;

  // What asks something of the person first, then Harper's applications in the making, then the rest from the
  // furthest along. Within a stage the sections' own order (newest first) holds. A saved posting that closed is
  // not among them: it waits under 완료 › 만료된 공고.
  const { rows, expiredRows } = useMemo(() => {
    const staged = (list: ProgressRow[]) =>
      list.map((row): ProgressEntry => ({ row, stage: getProgressStage(row) }));
    const expired = (row: ProgressRow) =>
      row.state.section === "saved" &&
      row.item !== null &&
      isProgressPostingExpired(row.item, now);
    const furthestFirst = staged([...sections.applied, ...sections.saved].filter((row) => !expired(row))).sort(
      (a, b) =>
        PROGRESS_STAGES.indexOf(b.stage as ProgressStage) - PROGRESS_STAGES.indexOf(a.stage as ProgressStage)
    );
    return {
      rows: [
        ...staged(sections.needs_you),
        ...staged(sections.preparing),
        ...furthestFirst,
      ],
      expiredRows: staged(sections.saved.filter(expired)),
    };
  }, [now, sections]);
  // 종료 and what was put away earlier, both shown as 종료.
  const endedRows = useMemo(
    () =>
      ended.opportunities.flatMap((item): ProgressEntry[] => {
        const state = getProgressRowStatus({ item, application: null, now });
        return state ? [{ row: { key: item.id, item, application: null, state }, stage: "closed" }] : [];
      }),
    [ended.opportunities, now]
  );
  // A stage's count is what this page shows in it, or the server's count while its list has more to load.
  const stageCount = (key: ProgressStage) => {
    const loaded = rows.filter((entry) => entry.stage === key).length;
    const more = key === "saved" ? saved.hasMore : applied.hasMore;
    return more ? Math.max(loaded, counts.savedStages[key] ?? 0) : loaded;
  };
  const shown =
    stage === "all"
      ? rows
      : stage !== "offer"
        ? rows.filter((entry) => entry.stage === stage)
        : doneTab === "expired"
          ? expiredRows
          : [...rows.filter((entry) => entry.stage === "offer"), ...endedRows];
  // 더 보기 only where the list behind the shown stage has more: 저장함 is one list, the later stages another, and
  // 완료 › 종료 its own.
  const savedMore =
    saved.hasMore && (stage === "all" || stage === "saved" || (stage === "offer" && doneTab === "expired"));
  const appliedMore = applied.hasMore && stage !== "saved" && !(stage === "offer" && doneTab === "expired");
  const endedMore = ended.hasMore && stage === "offer" && doneTab === "ended";
  const needsYou = shown.filter(
    (entry) => entry.row.state.section === "needs_you"
  );
  const rest = shown.filter((entry) => entry.row.state.section !== "needs_you");

  const renderRow = ({ row, stage: rowStage }: ProgressEntry) => {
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
        facts={item ? getOpportunityFacts(item, locale, t, undefined, { inList: true }) : []}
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

  const anyRows = rows.length > 0 || expiredRows.length > 0 || endedRows.length > 0;

  if (!anyRows && loading) {
    return (
      <div className={DOTS_PROGRESS_PAGE} aria-busy="true">
        {/* Items still loading take the items' own shape: a logo, a title, a line and the track. */}
        <div className="grid">
          {[0, 1, 2].map((index) => (
            <div key={index} className={DOTS_FEED_ITEM}>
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

  if (!anyRows && stage !== "offer") {
    return (
      <div className={DOTS_PROGRESS_PAGE}>
        <DotsEmpty
          face={<HarperFace state="idle" size={56} />}
          title={t("career.dots.progress.empty", "저장하거나 지원한 기회가 아직 없어요")}
        >
          <DotsButton variant="primary" onClick={onOpenRecommended}>
            {t("career.dots.progress.open_recommended", "추천 보기")}
          </DotsButton>
        </DotsEmpty>
      </div>
    );
  }

  return (
    <div className={DOTS_PROGRESS_PAGE}>
      {/* The pipeline at a glance: how many opportunities sit at each stage. A stage filters the list below. */}
      <nav
        className="border-b border-dots-border pb-6 @max-[440px]:pb-5"
        aria-label={t("career.dots.progress.stages", "단계별로 보기")}
      >
        <ol className={STAGES.list}>
          {PROGRESS_STAGES.map((key) => {
            // 완료 is where the pipeline ends: its name alone, in the middle of the tile.
            const final = key === "offer";
            return (
              <li key={key} className={STAGES.item}>
                <BareButton
                  type="button"
                  className={cn(STAGES.tile, final && STAGES.tileFinal)}
                  aria-pressed={stage === key}
                  onClick={() => onStageChange(stage === key ? "all" : key)}
                >
                  {final ? null : <span className={STAGES.count}>{stageCount(key).toLocaleString()}</span>}
                  <span className={final ? STAGES.finalLabel : STAGES.label}>{getDotsStageLabel(key, t)}</span>
                </BareButton>
              </li>
            );
          })}
        </ol>
      </nav>
      {stage === "offer" ? (
        <DotsSegment<"ended" | "expired">
          size="sm"
          // 완료's two tabs (종료 | 만료된 공고), as wide as their names.
          className="self-start"
          label={getDotsStageLabel("offer", t)}
          value={doneTab}
          items={[
            { value: "ended", label: getDotsStageLabel("closed", t) },
            { value: "expired", label: t("career.dots.progress.expired_tab", "만료된 공고") },
          ]}
          onChange={setDoneTab}
        />
      ) : null}
      {needsYou.length ? (
        <DotsListSection
          id="career-dots-progress-needs-you"
          title={t("career.dots.progress.needs_you", "확인이 필요해요")}
          count={needsYou.length}
        >
          {needsYou.map(renderRow)}
        </DotsListSection>
      ) : null}
      {rest.length ? (
        <DotsListSection
          id="career-dots-progress-rest"
          title={
            needsYou.length
              ? t("career.dots.progress.all", "전체")
              : undefined
          }
        >
          {rest.map(renderRow)}
        </DotsListSection>
      ) : null}
      {!shown.length && !(stage === "offer" && doneTab === "ended" && ended.isLoading) ? (
        <p className={cn(DOTS_QUIET_LINE, "py-0")}>
          {stage === "offer" && doneTab === "expired"
            ? t("career.dots.progress.expired_empty", "만료된 공고가 없어요.")
            : t(
                "career.dots.progress.stage_empty",
                "이 단계에 있는 기회가 없어요."
              )}
        </p>
      ) : null}
      {savedMore || appliedMore || endedMore ? (
        <DotsLoadMore
          loading={saved.isLoading || applied.isLoading || ended.isLoading}
          onLoadMore={() => {
            if (savedMore) saved.loadMore();
            if (appliedMore) applied.loadMore();
            if (endedMore) ended.loadMore();
          }}
        />
      ) : null}
    </div>
  );
}

/** A row of the feed and the stage its tag names: 완료 › 종료 rows are 종료, a stage the pipeline does not count. */
type ProgressEntry = { row: ProgressRow; stage: DotsStage };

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
    <DotsButton
      size="sm"
      variant="primary"
      disabled={pending}
      onClick={onClick}
    >
      {label}
    </DotsButton>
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

/**
 * The pipeline at a glance: four tiles in a row, each a count over its stage's name, with a chevron centered in the
 * gap between two tiles. A tile filters the list below; the chosen one is outlined in ink. In a phone-wide list the
 * tiles close up and lose their chevrons, so every stage keeps its whole name.
 */
const STAGES = {
  // 완료 holds its name alone, so its tile is narrower than the three that carry a count.
  list: cn(
    "m-0 grid list-none grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,0.6fr)] gap-6 p-0",
    "@max-[560px]:gap-4 @max-[440px]:gap-1.5"
  ),
  item: cn(
    "relative flex min-w-0",
    "not-first:before:absolute not-first:before:top-1/2 not-first:before:-left-3 not-first:before:size-[7px]",
    "not-first:before:-translate-x-[70%] not-first:before:-translate-y-1/2 not-first:before:rotate-45",
    "not-first:before:border-t-[1.5px] not-first:before:border-r-[1.5px] not-first:before:border-dots-tertiary",
    "@max-[560px]:not-first:before:-left-2 @max-[440px]:not-first:before:hidden"
  ),
  tile: cn(
    "group/stage flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-dots-card bg-dots-wash px-4 py-3.5 text-left",
    // `!`: theme A's rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
    "!transition-[background-color,box-shadow] !duration-(--career-dots-fast) !ease-dots motion-reduce:!transition-none",
    "not-aria-pressed:hover:bg-dots-fill-strong",
    "aria-pressed:bg-white aria-pressed:shadow-[inset_0_0_0_1.5px_var(--career-dots-ink)]",
    "@max-[560px]:px-3 @max-[560px]:py-2.5 @max-[440px]:rounded-dots-item @max-[440px]:p-2.5"
  ),
  tileFinal: "items-center justify-center",
  // A number, not a name: the type scale's sizes without a role.
  count: "text-dots-heading font-dots-medium tracking-[-0.5px] text-dots-ink tabular-nums @max-[440px]:text-dots-title-lg",
  label: cn(DOTS_TEXT.overline, "max-w-full truncate group-aria-pressed/stage:text-dots-ink @max-[440px]:text-dots-2xs"),
  finalLabel: cn(DOTS_TEXT.subtitle, "max-w-full truncate @max-[440px]:text-dots-sm"),
} as const;
