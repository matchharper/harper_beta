import { useCareerWorkspaceNavigation } from "./CareerWorkspaceNavigationContext";
import { useCareerComposerReply } from "./CareerComposerReplyContext";
import { useOpportunityStatusChange } from "@/hooks/career/useOpportunityStatusChange";
import { useEventCallback } from "@/hooks/useEventCallback";
import type { CareerInternalOpportunityDecisionAction } from "@/lib/career/internalOpportunityDecision";
import { isPostingRoleId } from "@/lib/career/postingLinks";
import { ArrowLeft } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useMessages } from "@/i18n/useMessage";
import { useRouter } from "next/router";
import {
  useCareerHistoryContext,
  useCareerSidebarContext,
  useOptionalCareerProfileContext,
} from "./CareerSidebarContext";
import { useCareerChatActivityContext } from "./CareerChatPanelContext";
import { BareButton, MuteButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  CareerOpportunityType,
  type CareerHistoryOpportunity,
  type CareerHistoryOpportunityFeedback,
  type CareerOpportunitySavedStage,
} from "./types";
import {
  getCareerDefaultSavedStageForOpportunity,
  getCareerNegativeActionLabel,
  getCareerOpportunityInfoCopy,
  getCareerOpportunityPanelToneClassName,
  getCareerOpportunityTypeLabel,
  getCareerPositiveActionLabel,
} from "./opportunityTypeMeta";
import {
  compareNewOpportunityHistoryOrder,
} from "@/lib/opportunityType";
import {
  HistoryNegativeFeedbackModal,
  parseNegativeFeedbackReason,
  serializeNegativeFeedbackReason,
} from "./history/FeedbackModal";
import { HistoryOpportunityInlinePage } from "./history/HistoryOpportunityDetailContent";
import ExternalOpportunityApplyModal from "./history/ExternalOpportunityApplyModal";
import { useApplyWithHarper } from "./history/ApplyWithHarperButton";
import { getCompanyJoinRequestText, isCompanyOpportunity } from "./history/hiringPost";
import CareerCompanyPage from "./company/CareerCompanyPage";
import OpportunityDetailPage from "./history/OpportunityDetailPage";
import PostingDetailPage from "./history/PostingDetailPage";
import InternalConnectionAcceptanceModal from "./InternalConnectionAcceptanceModal";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import React from "react";
import {
  canChangeCareerOpportunityManagementStatus,
  getCareerOpportunityManagementStatus,
  getSavedOpportunityManagementStatus,
  getSavedOpportunityStatusFromQuery,
  getSavedOpportunityStatusQueryValue,
  getSavedStageForManagementStatus,
  type CareerOpportunityManagementStatus,
  type SavedOpportunityManagementStatus,
} from "./history/savedOpportunityStatus";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerMobileHistoryOpportunities } from "@/hooks/career/useCareerMobileHistoryOpportunities";
import {
  InternalOpportunityDecisionChangeModal,
  type InternalOpportunityDecisionChangeRequest,
} from "./history/InternalOpportunityDecisionActions";
import { getHistoryOpportunityBucket, isSavedHistoryOpportunity } from "@/hooks/career/careerSessionData";
import CareerJobLinkImportButton from "./history/CareerJobLinkImportButton";
import { EvaluatedOptionsPage, type EvaluatedTab } from "./history/EvaluatedOptions";
import { CategoryBar, CategoryWindow, FillLine, MoreButton, useOpportunityCategories } from "./connections/ConnectionCategories";
import { ConnectionProgress } from "./connections/ConnectionOpportunities";
import { ConnEmpty } from "./connections/parts";
import { useInitialOpportunitySearchStatus } from "./CareerInitialOpportunitySearchStatus";
import CareerDotsOpportunityTabs, {
  type DotsOpportunityView,
} from "./dots/CareerDotsOpportunityTabs";
import CareerDotsProgressBoard from "./dots/CareerDotsProgressBoard";
import CareerDotsRecommendedList, {
  CareerDotsRecommendedEmpty,
} from "./dots/CareerDotsRecommendedList";
import { CareerPageBack } from "./dots/CareerDotsPanelChrome";
import {
  DotsPassedList,
} from "./dots/opportunities/DotsKeptLists";
import { getDotsPlaceLabels } from "./dots/opportunities/labels";
import {
  DOTS_PROGRESS_PAGE,
  DOTS_QUIET_LINE,
  DOTS_RECOMMENDED_PAGE,
  DotsLoadMore,
} from "./dots/opportunities/DotsFeed";
import { holdKeptSave } from "./dots/opportunities/keptNotice";
import { careerPanelScroller, careerScrollerTop } from "./careerPanelScroller";
import { showToast } from "@/components/toast/toast";
import { Archive02 } from "@/components/animate-ui/icons/hugeicons/archive-02";
import { ArrowRight01 } from "@/components/animate-ui/icons/hugeicons/arrow-right-01";
import { DotsButton } from "./dots/CareerDotsControls";
import { DotsIcon } from "./dots/DotsIcon";
import { dotsIconButton } from "./dots/dotsStyles";
type HistoryTabId = "new" | "saved" | "archived";
// 종료 and 보관 ("hidden") sit together under 진행 상황's 완료 › 종료.
type HistoryDisplayTabId =
  | "new"
  | "saved"
  | "applied"
  | "hidden"
  | "archived"
  | "closed"
  | "kept"
  | "disliked";

const HISTORY_TAB_QUERY_KEY = "historyTab";
const HISTORY_SAVED_STAGE_QUERY_KEY = "savedStage";
/** The company page opened from an opportunity: `company=<company_db id>`. */
const HISTORY_COMPANY_QUERY_KEY = "company";
const HISTORY_ROLE_QUERY_KEY = "id";
/** A posting opened from 비슷한 기회 before it is one of this person's opportunities: `posting=<role id>`. */
const HISTORY_POSTING_QUERY_KEY = "posting";
/** Every option Harper's searches evaluated, as a page of 새 기회: `reviewed=roles|companies`. */
const HISTORY_REVIEWED_QUERY_KEY = "reviewed";
const CAREER_HISTORY_PATHNAME = "/career/history";
const CAREER_PREVIEW_PATHNAME = "/career/preview";

const isHistoryTabId = (value: unknown): value is HistoryTabId =>
  value === "new" || value === "saved" || value === "archived";

const getQueryValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const getNormalizedQueryValue = (value: string | string[] | undefined) =>
  String(getQueryValue(value) ?? "").trim();

const getNormalizedPathname = (path: string) =>
  path.split(/[?#]/)[0]?.replace(/\/+$/, "") || "/career";

const getCareerHistoryLocationPathname = (path: string) =>
  getNormalizedPathname(path) === CAREER_PREVIEW_PATHNAME
    ? CAREER_PREVIEW_PATHNAME
    : CAREER_HISTORY_PATHNAME;

const isCareerHistoryPanelPathname = (path: string) => {
  const pathname = getNormalizedPathname(path);
  return (
    pathname === CAREER_HISTORY_PATHNAME || pathname === CAREER_PREVIEW_PATHNAME
  );
};

const getOpportunityUrlRoleId = (item: CareerHistoryOpportunity | null) =>
  String(item?.roleId ?? "").trim();

const compareRecommendedAtDesc = (
  left: CareerHistoryOpportunity,
  right: CareerHistoryOpportunity
) => Date.parse(right.recommendedAt) - Date.parse(left.recommendedAt);

type CareerTHelper = ReturnType<typeof useCareerT>;

const fallbackCareerT: CareerTHelper = (_key, koSource) => koSource;

export const formatEmploymentType = (value: string, tArg?: CareerTHelper) => {
  const t = tArg ?? fallbackCareerT;
  const normalized = value.trim().toLowerCase().replaceAll("-", "_");
  if (!normalized) return null;
  if (normalized === "full_time")
    return t("career.onboarding.onboarding.166o9pn", "풀타임");
  if (normalized === "part_time")
    return t("career.common.career_history_panel.090irfh", "파트타임");
  if (normalized === "internship")
    return t("career.common.career_history_panel.0sbhtqh", "인턴");
  if (normalized === "contract")
    return t("career.common.career_history_panel.1rvnrzl", "계약직");
  if (normalized === "fractional") return "Fractional";
  return value.trim().replaceAll("_", " ");
};

export const formatWorkMode = (value: string | null, tArg?: CareerTHelper) => {
  const t = tArg ?? fallbackCareerT;
  if (value === "remote")
    return t("career.common.career_history_panel.0gesjui", "원격근무");
  if (value === "hybrid")
    return t("career.common.career_history_panel.0taw0z7", "대면 + 원격");
  if (value === "onsite")
    return t("career.common.career_history_panel.06sq5fd", "대면근무");
  return value;
};

const getDefaultSavedStage = (item: CareerHistoryOpportunity) =>
  getCareerDefaultSavedStageForOpportunity(item);

export const getResolvedSavedStage = (item: CareerHistoryOpportunity) =>
  item.savedStage ?? getDefaultSavedStage(item);

const isNewOpportunity = (item: CareerHistoryOpportunity) =>
  getHistoryOpportunityBucket(item) === "new";

const isSavedOpportunity = isSavedHistoryOpportunity;

const isArchivedOpportunity = (item: CareerHistoryOpportunity) =>
  getHistoryOpportunityBucket(item) === "archived";

export const getPositiveActionLabel = (
  item: CareerHistoryOpportunity,
  t?: CareerTHelper
) => getCareerPositiveActionLabel(item.opportunityType, t);

export const getNegativeActionLabel = (
  item: CareerHistoryOpportunity,
  t?: CareerTHelper
) => getCareerNegativeActionLabel(item.opportunityType, t);

export const getOpportunityTypeLabel = (
  item: CareerHistoryOpportunity,
  t: CareerTHelper = fallbackCareerT
) =>
  item.hiringPost && !item.isInternal
    ? t(
        "career.history.hiring_post.label",
        // career-i18n-skip-next-line: localized fallback for exported helper.
        "채용 글"
      )
    : item.isUserAdded
    ? t(
        "career.history.job_link_import.source_label",
        // career-i18n-skip-next-line: localized fallback for exported helper.
        "직접 추가한 기회"
      )
    : getCareerOpportunityTypeLabel(item.opportunityType, t);

export const getOpportunityInfoCopy = (
  opportunityType: CareerOpportunityType,
  t?: CareerTHelper
) => getCareerOpportunityInfoCopy(opportunityType, t);

export const getSavedStageLabel = (
  stage: CareerOpportunitySavedStage,
  item: CareerHistoryOpportunity,
  tArg?: CareerTHelper
) => {
  const t = tArg ?? fallbackCareerT;
  if (stage === "applied") {
    return t("career.common.career_history_panel.applied", "지원함");
  }
  if (stage === "connected")
    return t("career.common.career_history_panel.0y27adb", "진행중");
  if (stage === "closed")
    return t("career.common.career_history_panel.1hsndwk", "진행 종료");
  if (stage === "hidden")
    return t("career.common.career_history_panel.1aylp85", "보관함");
  return t("career.common.career_history_panel.interested_status", "관심 있음");
};

export const getOpportunityStatusLabel = (
  item: CareerHistoryOpportunity,
  tArg?: CareerTHelper
) => {
  const t = tArg ?? fallbackCareerT;
  if (item.feedback === "negative")
    return t("career.common.career_history_panel.1vrs10j", "숨긴 포지션");
  if (isSavedHistoryOpportunity(item)) {
    return getSavedStageLabel(getResolvedSavedStage(item), item, t);
  }
  return null;
};

/**
 * 대면근무 and 풀타임 are what most openings are, so a line in a list leaves them out and says only what differs; the
 * opportunity's own page still names them.
 */
export const isUsualWorkMode = (value: string | null) => value === "onsite";
export const isUsualEmploymentType = (value: string) =>
  value.trim().toLowerCase().replaceAll("-", "_") === "full_time";

export const getMetaItems = (
  item: CareerHistoryOpportunity,
  t?: CareerTHelper,
  { inList = false }: { inList?: boolean } = {}
) =>
  [
    inList && isUsualWorkMode(item.workMode) ? null : formatWorkMode(item.workMode, t),
    ...item.employmentTypes
      .filter((value) => !inList || !isUsualEmploymentType(value))
      .map((value) => formatEmploymentType(value, t)),
  ].filter(Boolean) as string[];

export const getOpportunityPanelTone = (item: CareerHistoryOpportunity) =>
  getCareerOpportunityPanelToneClassName(item.opportunityType);

export const HistoryFeedbackButton = ({
  className,
  disabled,
  hint,
  icon,
  label,
  onClick,
}: {
  className: string;
  disabled: boolean;
  hint?: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) => (
  <BareButton
    type="button"
    onClick={onClick}
    disabled={disabled}
    className={cn(
      "flex min-h-[40px] w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm leading-5 transition-colors disabled:cursor-not-allowed disabled:opacity-60",
      className
    )}
  >
    <span className="flex items-center gap-2">
      {icon}
      <span>{label}</span>
    </span>
    {hint ? <span className="text-[12px]">{hint}</span> : null}
  </BareButton>
);

type HistoryEmptyStateVariant = "onboarding" | "searching" | "matching";

const CareerHistoryPanel = ({
  mobileBackTarget,
}: {
  mobileBackTarget?: HTMLElement | null;
}) => {
  const t = useCareerT();
  // 추천 (추천 · 전체 보기) and 진행 상황 (완료 › 종료 · 만료된 공고, and 넘긴 기회 one page away).
  const logCareerEvent = useCareerLogEvent();
  const router = useRouter();
  const {
    user,
    stage,
    isOnboardingDone,
    opportunityRun,
    opportunityRunTriggerPending,
    callStartPending,
    onStartCallMode,
    onUseChatOnly,
  } = useCareerSidebarContext();
  const initialSearchStatus = useInitialOpportunitySearchStatus(opportunityRun);
  const {
    historyOpportunityCounts,
    historyOpportunities,
    historyLoading,
    historyLoadingMore,
    historyUpdatingOpportunityIds,
    historyUpdateError,
    onLoadMoreHistoryOpportunities,
    onLoadSavedStageHistoryOpportunityPages,
    getHistoryOpportunityPageFilterState,
    onLoadHistoryOpportunityByRoleId,
    onLoadHistoryOpportunityTimeline,
    onMarkHistoryOpportunityClicked,
    onMarkHistoryOpportunityViewed,
    onChangeInternalHistoryOpportunityDecision,
    onUpdateHistoryOpportunityFeedback,
    onUpdateHistoryOpportunitySavedStage,
    onUpdateHistoryOpportunityTalentMemo,
  } = useCareerHistoryContext();
  const feedbackRoleQueryIgnoreRef = useRef<string | null>(null);
  const listRoot = useRef<HTMLDivElement>(null);
  const returnToCard = useRef<{
    id: string;
    tab: HistoryDisplayTabId;
    offset: number;
  } | null>(null);
  const { locale } = useMessages();
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const [externalApplyOpportunity, setExternalApplyOpportunity] =
    useState<CareerHistoryOpportunity | null>(null);
  const [
    internalConnectionAcceptanceOpportunity,
    setInternalConnectionAcceptanceOpportunity,
  ] = useState<CareerHistoryOpportunity | null>(null);
  const [negativePromptOpportunityId, setNegativePromptOpportunityId] =
    useState<string | null>(null);
  const [negativePromptSelectedOptions, setNegativePromptSelectedOptions] =
    useState<string[]>([]);
  const [negativePromptCustomReason, setNegativePromptCustomReason] =
    useState("");
  const [internalDecisionChangeRequest, setInternalDecisionChangeRequest] =
    useState<InternalOpportunityDecisionChangeRequest | null>(null);
  const [companyDetailOpportunity, setCompanyDetailOpportunity] =
    useState<CareerHistoryOpportunity | null>(null);
  const companyPagePushedRef = useRef(false);
  const historyQuery = router.query;
  const currentHistoryTabQuery = historyQuery[HISTORY_TAB_QUERY_KEY];
  const currentSavedStageQuery = historyQuery[HISTORY_SAVED_STAGE_QUERY_KEY];
  const currentRoleQuery = historyQuery[HISTORY_ROLE_QUERY_KEY];
  const requestedCompanyDbId = (() => {
    const value = Number(getQueryValue(historyQuery[HISTORY_COMPANY_QUERY_KEY]));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
  })();
  const companyDetailCompanyDbId = requestedCompanyDbId;
  const requestedPostingRoleId =
    getNormalizedQueryValue(historyQuery[HISTORY_POSTING_QUERY_KEY]) || null;
  const requestedReviewedTab: EvaluatedTab | null = (() => {
    const value = getNormalizedQueryValue(historyQuery[HISTORY_REVIEWED_QUERY_KEY]);
    return value === "roles" || value === "companies" ? value : null;
  })();
  const postingPagesPushedRef = useRef(0);
  const requestedHistoryTab = getQueryValue(currentHistoryTabQuery);
  const activeTab: HistoryTabId = isHistoryTabId(requestedHistoryTab)
    ? requestedHistoryTab
    : "new";
  const activeSavedStatus = getSavedOpportunityStatusFromQuery(
    currentSavedStageQuery
  );
  // The page, read from the URL: 넘긴 기회 is historyTab=archived, 살펴본 공고 is reviewed=…, and what ended
  // is 진행 상황's 완료 (savedStage=closed|hidden opens it on 종료).
  const dotsView: DotsOpportunityView =
    activeTab === "archived"
      ? "passed"
      : activeTab === "saved"
        ? "progress"
        : requestedReviewedTab !== null
          ? "reviewed"
          : "new";

  const workspaceNavigation = useCareerWorkspaceNavigation();
  const { setReplyTarget: setComposerReplyTarget } = useCareerComposerReply();
  const openChatTab = useCallback(
    (eventName = "click_history_empty_open_chat") => {
      logCareerEvent(eventName);
      if (workspaceNavigation) { workspaceNavigation.openChat(); return; }
      const query: Record<string, string> = {};
      const invite = getQueryValue(router.query.invite);
      const mail = getQueryValue(router.query.mail);
      if (invite) query.invite = invite;
      if (mail) query.mail = mail;

      void router.push({
        pathname: "/career/chat",
        query: Object.keys(query).length > 0 ? query : undefined,
      });
    },
    [logCareerEvent, router, workspaceNavigation]
  );

  const startOnboardingChatFromGate = useCallback(() => {
    logCareerEvent("click_history_internal_connection_onboarding_chat");
    onUseChatOnly?.();
    openChatTab("navigate_history_internal_connection_onboarding_chat");
    window.setTimeout(() => {
      const composer = document.getElementById(
        "career-chat-composer"
      ) as HTMLTextAreaElement | null;
      composer?.focus();
    }, 150);
  }, [logCareerEvent, onUseChatOnly, openChatTab]);

  const startOnboardingCallFromGate = useCallback(() => {
    logCareerEvent("click_history_internal_connection_onboarding_call");
    openChatTab("navigate_history_internal_connection_onboarding_call");
    void onStartCallMode?.();
  }, [logCareerEvent, onStartCallMode, openChatTab]);

  const updateHistoryLocation = useCallback(
    (
      nextTab: HistoryTabId,
      nextSavedStatus: SavedOpportunityManagementStatus,
      options?: {
        /** Omitted keeps the open company page; null closes it. */
        companyDbId?: number | null;
        mode?: "push" | "replace";
        /** Omitted keeps the open posting page; null closes it. */
        postingRoleId?: string | null;
        /** Omitted keeps the evaluated-options page on 새 기회; null closes it. */
        reviewed?: EvaluatedTab | null;
        roleId?: string | null;
      }
    ) => {
      if (!router.isReady) return;
      const nextCompanyDbId =
        options?.companyDbId === undefined
          ? requestedCompanyDbId
          : options.companyDbId;
      const nextPostingRoleId =
        options?.postingRoleId === undefined
          ? requestedPostingRoleId
          : options.postingRoleId;
      // The page belongs to 새 기회; another tab closes it.
      const nextReviewed =
        nextTab !== "new"
          ? null
          : options?.reviewed === undefined
            ? requestedReviewedTab
            : options.reviewed;

      const normalizedHistoryTab = getQueryValue(currentHistoryTabQuery);
      const normalizedSavedStage = getQueryValue(currentSavedStageQuery);
      const nextSavedStageQuery =
        getSavedOpportunityStatusQueryValue(nextSavedStatus);
      const normalizedRoleId = getNormalizedQueryValue(currentRoleQuery);
      const nextRoleId = String(options?.roleId ?? "").trim();
      const nextPathname = getCareerHistoryLocationPathname(router.asPath);
      const isOnHistoryPath =
        getNormalizedPathname(router.asPath) === nextPathname;

      if (
        isOnHistoryPath &&
        normalizedHistoryTab === nextTab &&
        normalizedSavedStage === nextSavedStageQuery &&
        normalizedRoleId === nextRoleId &&
        requestedCompanyDbId === nextCompanyDbId &&
        requestedPostingRoleId === nextPostingRoleId &&
        requestedReviewedTab === nextReviewed
      ) {
        return;
      }

      const query: Record<string, string | string[] | undefined> = {
        ...router.query,
        [HISTORY_TAB_QUERY_KEY]: nextTab,
        [HISTORY_SAVED_STAGE_QUERY_KEY]: nextSavedStageQuery,
      };
      if (nextPathname === CAREER_PREVIEW_PATHNAME) {
        query.tab = "history";
      } else {
        delete query.tab;
      }

      if (nextRoleId) {
        query[HISTORY_ROLE_QUERY_KEY] = nextRoleId;
      } else {
        delete query[HISTORY_ROLE_QUERY_KEY];
      }
      if (nextCompanyDbId) {
        query[HISTORY_COMPANY_QUERY_KEY] = String(nextCompanyDbId);
      } else {
        delete query[HISTORY_COMPANY_QUERY_KEY];
      }
      if (nextPostingRoleId) {
        query[HISTORY_POSTING_QUERY_KEY] = nextPostingRoleId;
      } else {
        delete query[HISTORY_POSTING_QUERY_KEY];
      }
      if (nextReviewed) {
        query[HISTORY_REVIEWED_QUERY_KEY] = nextReviewed;
      } else {
        delete query[HISTORY_REVIEWED_QUERY_KEY];
      }

      const nextLocation = {
        pathname: nextPathname,
        query,
      };

      if (options?.mode === "replace") {
        void router.replace(nextLocation, undefined, {
          shallow: true,
          scroll: false,
        });
        return;
      }

      void router.push(nextLocation, undefined, {
        shallow: true,
        scroll: false,
      });
    },
    [
      currentHistoryTabQuery,
      currentRoleQuery,
      currentSavedStageQuery,
      requestedCompanyDbId,
      requestedPostingRoleId,
      requestedReviewedTab,
      router,
    ]
  );

  const clearHistoryRoleId = useCallback(() => {
    if (!router.isReady) return;
    if (!getNormalizedQueryValue(currentRoleQuery)) return;

    const query: Record<string, string | string[] | undefined> = {
      ...router.query,
    };
    const pathname = getCareerHistoryLocationPathname(router.asPath);
    if (pathname === CAREER_PREVIEW_PATHNAME) {
      query.tab = "history";
    } else {
      delete query.tab;
    }
    delete query[HISTORY_ROLE_QUERY_KEY];

    void router.replace(
      {
        pathname,
        query,
      },
      undefined,
      { shallow: true, scroll: false }
    );
  }, [currentRoleQuery, router]);

  useEffect(() => {
    if (!router.isReady) return;
    if (isCareerHistoryPanelPathname(router.asPath)) {
      return;
    }

    const query: Record<string, string | string[] | undefined> = {
      ...router.query,
    };
    delete query.tab;

    void router.replace(
      {
        pathname: CAREER_HISTORY_PATHNAME,
        query,
      },
      undefined,
      { shallow: true, scroll: false }
    );
  }, [router]);

  const sortedOpportunities = useMemo(
    () => [...historyOpportunities].sort(compareRecommendedAtDesc),
    [historyOpportunities]
  );
  const hasKnownHistoryOpportunities =
    sortedOpportunities.length > 0 || historyOpportunityCounts.total > 0;
  // 기회 divided into categories, for a person with connections; null for everyone else.
  const divided = useOpportunityCategories();
  const [editingCategory, setEditingCategory] = useState(false);
  const newItems = useMemo(() => sortedOpportunities.filter(isNewOpportunity).sort(compareNewOpportunityHistoryOrder), [sortedOpportunities]);
  const opportunityById = useMemo(
    () => new Map(sortedOpportunities.map((item) => [item.id, item])),
    [sortedOpportunities]
  );
  const opportunityByRoleId = useMemo(() => {
    const next = new Map<string, CareerHistoryOpportunity>();

    for (const item of sortedOpportunities) {
      const roleId = getOpportunityUrlRoleId(item);
      if (roleId && !next.has(roleId)) {
        next.set(roleId, item);
      }
    }

    return next;
  }, [sortedOpportunities]);
  const requestedRoleId = getNormalizedQueryValue(currentRoleQuery);
  const requestedOpportunity = requestedRoleId
    ? (opportunityByRoleId.get(requestedRoleId) ?? null)
    : null;
  const activeOpportunity =
    activeTab === "new" &&
    requestedOpportunity &&
    isNewOpportunity(requestedOpportunity)
      ? requestedOpportunity
      : null;
  const hasMoreNewOpportunities =
    newItems.length < historyOpportunityCounts.new;
  const shownNewItems = divided ? divided.inView(newItems) : newItems;
  // The list is read page by page, newest first; a category reads on until everything in it has been read.
  const categoryHasMore = hasMoreNewOpportunities && shownNewItems.length < (divided?.count ?? 0);

  // The URL is the single source of truth for saved/archived detail visibility.
  // Keeping a second local selection here leaves the detail open when browser
  // Back removes `id` from the URL.
  // A new opportunity opens as its own detail page instead of expanding in the list.
  const modalOpportunity =
    activeOpportunity
      ? activeOpportunity
      : activeTab === "saved" &&
    requestedOpportunity &&
    isSavedOpportunity(requestedOpportunity)
      ? requestedOpportunity
      : activeTab === "archived" &&
          requestedOpportunity &&
          isArchivedOpportunity(requestedOpportunity)
        ? requestedOpportunity
        : null;

  // Browser Back can close the company page; the opportunity it was opened from goes with it.
  const companyPageSourceOpportunity =
    requestedCompanyDbId !== null ? companyDetailOpportunity : null;

  // The detail closed after a reaction is that moment only: once its `id` leaves the URL,
  // a later link to the same opportunity (a chat note, say) opens it as usual.
  useEffect(() => {
    if (
      feedbackRoleQueryIgnoreRef.current &&
      feedbackRoleQueryIgnoreRef.current !== requestedRoleId
    ) {
      feedbackRoleQueryIgnoreRef.current = null;
    }
  }, [requestedRoleId]);

  useEffect(() => {
    if (activeTab !== "new" || !requestedRoleId || !requestedOpportunity)
      return;
    if (feedbackRoleQueryIgnoreRef.current !== requestedRoleId) return;
    if (isNewOpportunity(requestedOpportunity)) return;
    updateHistoryLocation("new", activeSavedStatus, {
      mode: "replace",
      roleId: null,
    });
  }, [
    activeSavedStatus,
    activeTab,
    requestedOpportunity,
    requestedRoleId,
    updateHistoryLocation,
  ]);

  const isCareerOnboardingComplete = isOnboardingDone || stage === "completed";
  const { onForceCompleteOnboarding } = useCareerChatActivityContext();
  const interviewSkippedForGtmMail =
    !isCareerOnboardingComplete &&
    Boolean(internalConnectionAcceptanceOpportunity?.fromGtmMail) &&
    Boolean(onForceCompleteOnboarding);

  const negativePromptOpportunity = useMemo(
    () =>
      negativePromptOpportunityId
        ? (opportunityById.get(negativePromptOpportunityId) ?? null)
        : null,
    [negativePromptOpportunityId, opportunityById]
  );

  // A link to an opportunity the list has not loaded reads the whole opportunity.
  const detailQuery = useQuery({
    queryKey: ["career-history-role", user?.id, locale, requestedRoleId],
    queryFn: async () =>
      (await onLoadHistoryOpportunityByRoleId(requestedRoleId)) ?? null,
    enabled: Boolean(
      router.isReady &&
      user &&
      requestedRoleId &&
      !historyLoading &&
      !requestedOpportunity
    ),
    retry: false,
    refetchOnWindowFocus: false,
  });
  // A posting that is not one of this person's opportunities (one Harper named in an email, say) opens its posting
  // page, which reads any posting, instead of "not found".
  const requestedPostingNotTheirs =
    detailQuery.isSuccess &&
    detailQuery.data === null &&
    !requestedOpportunity &&
    isPostingRoleId(requestedRoleId);
  useEffect(() => {
    if (!requestedPostingNotTheirs || !requestedRoleId) return;
    updateHistoryLocation(activeTab, activeSavedStatus, {
      companyDbId: null,
      mode: "replace",
      postingRoleId: requestedRoleId,
      roleId: null,
    });
  }, [activeSavedStatus, activeTab, requestedPostingNotTheirs, requestedRoleId, updateHistoryLocation]);
  // A listed opportunity already has everything but its activity timeline.
  const timelineOpportunity =
    requestedOpportunity && !requestedOpportunity.activityTimelineLoaded
      ? requestedOpportunity
      : null;
  const timelineQuery = useQuery({
    queryKey: ["career-history-timeline", user?.id, timelineOpportunity?.id],
    queryFn: async () => {
      if (timelineOpportunity)
        await onLoadHistoryOpportunityTimeline(timelineOpportunity);
      return true;
    },
    enabled: Boolean(user && timelineOpportunity),
    retry: false,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!router.isReady || !requestedRoleId || !requestedOpportunity) return;

    if (
      feedbackRoleQueryIgnoreRef.current === requestedRoleId &&
      requestedOpportunity.feedback !== null
    ) {
      return;
    }

    const roleId = getOpportunityUrlRoleId(requestedOpportunity);
    if (!roleId) {
      clearHistoryRoleId();
      return;
    }

    if (activeTab === "archived" && isArchivedOpportunity(requestedOpportunity)) {
      return;
    }

    if (isNewOpportunity(requestedOpportunity)) {
      updateHistoryLocation("new", activeSavedStatus, {
        mode: "replace",
        roleId,
      });
      return;
    }

    if (isSavedOpportunity(requestedOpportunity)) {
      const savedStatus =
        getSavedOpportunityManagementStatus(requestedOpportunity);
      updateHistoryLocation("saved", savedStatus, {
        mode: "replace",
        roleId,
      });
      return;
    }

    if (isArchivedOpportunity(requestedOpportunity)) {
      updateHistoryLocation("archived", activeSavedStatus, {
        mode: "replace",
        roleId,
      });
    }
  }, [
    activeSavedStatus,
    activeTab,
    clearHistoryRoleId,
    requestedOpportunity,
    requestedRoleId,
    router.isReady,
    updateHistoryLocation,
  ]);

  useEffect(() => {
    if (
      activeTab !== "new" ||
      !activeOpportunity ||
      activeOpportunity.viewedAt
    ) {
      return;
    }

    void onMarkHistoryOpportunityViewed(activeOpportunity.id);
  }, [activeOpportunity, activeTab, onMarkHistoryOpportunityViewed]);

  useEffect(() => {
    if (activeTab === "new" || !modalOpportunity || modalOpportunity.viewedAt) {
      return;
    }

    void onMarkHistoryOpportunityViewed(modalOpportunity.id);
  }, [activeTab, modalOpportunity, onMarkHistoryOpportunityViewed]);

  const openUrl = useCallback((url: string | null | undefined) => {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  }, []);

  const openHistoryLink = useEventCallback(
    (item: CareerHistoryOpportunity, url: string | null | undefined) => {
      if (!url) return;
      logCareerEvent(
        "click_history_open_jd",
        item.companyDbId != null ? { companyId: item.companyDbId } : undefined,
      );
      void onMarkHistoryOpportunityClicked(item.id);
      openUrl(url);
    },
  );

  const openHistoryCompanyInfo = useEventCallback(
    (item: CareerHistoryOpportunity) => {
      const fallbackUrl = item.companyHomepageUrl ?? item.companyLinkedinUrl;
      if (!item.companyDbId && !fallbackUrl) return;

      logCareerEvent(
        "click_history_open_company",
        item.companyDbId != null ? { companyId: item.companyDbId } : undefined,
      );
      void onMarkHistoryOpportunityClicked(item.id);

      if (item.companyDbId) {
        setCompanyDetailOpportunity(item);
        companyPagePushedRef.current = true;
        updateHistoryLocation(activeTab, activeSavedStatus, {
          companyDbId: item.companyDbId,
          mode: "push",
          roleId: requestedRoleId,
        });
        return;
      }

      openUrl(fallbackUrl);
    },
  );

  const closeCompanyDetail = useCallback(() => {
    setCompanyDetailOpportunity(null);
    if (companyPagePushedRef.current) {
      companyPagePushedRef.current = false;
      router.back();
      return;
    }
    updateHistoryLocation(activeTab, activeSavedStatus, {
      companyDbId: null,
      mode: "replace",
      roleId: requestedRoleId,
    });
  }, [activeSavedStatus, activeTab, requestedRoleId, router, updateHistoryLocation]);

  const openPostingPage = useEventCallback((item: CareerHistoryOpportunity) => {
    // 비슷한 기회 next to a company are companies: they open as company pages.
    if (item.targetKind === "company") {
      if (!item.companyDbId) {
        openUrl(item.companyHomepageUrl ?? item.companyLinkedinUrl);
        return;
      }
      setCompanyDetailOpportunity(item);
      companyPagePushedRef.current = true;
      updateHistoryLocation(activeTab, activeSavedStatus, {
        companyDbId: item.companyDbId,
        mode: "push",
        roleId: requestedRoleId,
      });
      return;
    }
    postingPagesPushedRef.current += 1;
    updateHistoryLocation(activeTab, activeSavedStatus, {
      companyDbId: null,
      mode: "push",
      postingRoleId: item.roleId,
      roleId: requestedRoleId,
    });
  });

  // Leaving posting pages any other way (applying, opening another opportunity) ends the back stack.
  useEffect(() => {
    if (!requestedPostingRoleId) postingPagesPushedRef.current = 0;
  }, [requestedPostingRoleId]);

  const closePostingPage = useCallback(() => {
    if (postingPagesPushedRef.current > 0) {
      postingPagesPushedRef.current -= 1;
      router.back();
      return;
    }
    updateHistoryLocation(activeTab, activeSavedStatus, {
      mode: "replace",
      postingRoleId: null,
      roleId: requestedRoleId,
    });
  }, [activeSavedStatus, activeTab, requestedRoleId, router, updateHistoryLocation]);

  const requestNegativeFeedback = useCallback(
    (item: CareerHistoryOpportunity) => {
      const parsedReason = parseNegativeFeedbackReason(item);
      setNegativePromptOpportunityId(item.id);
      setNegativePromptSelectedOptions(parsedReason.selectedOptions);
      setNegativePromptCustomReason(parsedReason.customReason);
    },
    []
  );

  const toggleNegativeFeedbackOption = useCallback((value: string) => {
    setNegativePromptSelectedOptions((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
  }, []);

  const updateFeedbackForItem = useCallback(
    (
      item: CareerHistoryOpportunity,
      feedback: CareerHistoryOpportunityFeedback | null,
      options?: {
        beforeCommit?: () => Promise<boolean>;
        feedbackReason?: string | null;
        savedStage?: CareerOpportunitySavedStage | null;
        promptImmediately?: boolean;
      }
    ) => {
      const roleId = getOpportunityUrlRoleId(item);
      // Only a reaction inside that opportunity's open detail closes it.
      if (activeTab === "new" && feedback !== null && roleId === requestedRoleId) {
        feedbackRoleQueryIgnoreRef.current = roleId;
      }
      return onUpdateHistoryOpportunityFeedback(item.id, feedback, {
        beforeCommit: options?.beforeCommit,
        fallbackOpportunity: item,
        feedbackReason: options?.feedbackReason ?? null,
        interactionSource: "position_tab",
        promptImmediately:
          options?.promptImmediately ??
          (feedback !== null &&
            activeTab === "new" &&
            item.feedback === null &&
            historyOpportunityCounts.new <= 1),
        savedStage:
          feedback === "positive"
            ? (options?.savedStage ?? getResolvedSavedStage(item))
            : null,
      });
    },
    [
      activeTab,
      historyOpportunityCounts.new,
      onUpdateHistoryOpportunityFeedback,
      requestedRoleId,
    ]
  );

  const applyWithHarper = useApplyWithHarper();
  // After asking Harper to apply: that opportunity's page opens with the chat beside it, where Harper's work on it
  // shows.
  const openChatAfterHarperRequest = useEventCallback(
    (item: CareerHistoryOpportunity) => {
      feedbackRoleQueryIgnoreRef.current = null;
      updateHistoryLocation("saved", "all", {
        postingRoleId: null,
        roleId: getOpportunityUrlRoleId(item),
      });
      workspaceNavigation?.openChat();
    }
  );
  const handleApplyOpportunity = useEventCallback(
    (item: CareerHistoryOpportunity) => {
      logCareerEvent("click_history_external_apply", {
        roleId: item.roleId,
        opportunityId: item.id,
      });
      if (!isCompanyOpportunity(item)) {
        setExternalApplyOpportunity(item);
        return;
      }
      void applyWithHarper.start(item, {
        source: "opportunity_card",
        save: () => {
          logCareerEvent("click_history_external_apply_with_harper", {
            roleId: item.roleId,
            opportunityId: item.id,
          });
          return onUpdateHistoryOpportunitySavedStage(item.id, "saved", item);
        },
        onOpenChat: () => openChatAfterHarperRequest(item),
        requestText: (opportunity) => getCompanyJoinRequestText(opportunity, t),
      });
    },
  );
  // 저장 on a recommendation is held while its notice is up, so 취소하기 sends nothing (keptNotice.ts).
  const keptNoticeHold = (item: CareerHistoryOpportunity) =>
    item.feedback === null ? { beforeCommit: () => holdKeptSave(item) } : undefined;
  const handleKeepOpportunity = useEventCallback(
    (item: CareerHistoryOpportunity) => {
      return updateFeedbackForItem(item, "keep", keptNoticeHold(item));
    },
  );
  const handleInternalDecisionAction = useCallback(
    (
      item: CareerHistoryOpportunity,
      action: CareerInternalOpportunityDecisionAction,
    ) => setInternalDecisionChangeRequest({ action, item }),
    [],
  );
  // 이미 지원했어요 on a recommendation (⋯): they applied outside Harper. The same record as 직접 지원했어요 in the
  // apply dialog; it moves to 진행 상황 as 지원함, and an open page stays open there.
  const markAppliedMyself = useEventCallback(
    async (item: CareerHistoryOpportunity) => {
      logCareerEvent("click_history_external_apply_directly", {
        roleId: item.roleId,
        opportunityId: item.id,
        source: "menu",
      });
      const saved = await onUpdateHistoryOpportunitySavedStage(item.id, "applied", item);
      if (saved !== true) return;
      if (getNormalizedQueryValue(currentRoleQuery)) {
        updateHistoryLocation("saved", "applied", {
          mode: "replace",
          roleId: getOpportunityUrlRoleId(item),
        });
        return;
      }
      showToast({
        message: t("career.dots.menu.applied_myself_done", "진행 상황에 지원함으로 옮겼어요."),
      });
    }
  );
  // 이 회사 추천 안 받기 (⋯): the company goes on the excluded companies, the same list as 설정 > 제외 회사, which
  // search and recommendations skip by name; this recommendation is passed with that as its reason. 되돌리기 undoes both.
  const profile = useOptionalCareerProfileContext();
  const blockCompany = useEventCallback(
    async (item: CareerHistoryOpportunity) => {
      const company = item.companyName.trim();
      if (!profile || !company) return;
      logCareerEvent("click_history_block_company", {
        roleId: item.roleId,
        opportunityId: item.id,
      });
      if ((await profile.onAddBlockedCompany(company)) !== true) {
        showToast({
          message: t("career.dots.menu.block_company_failed", "저장하지 못했어요. 다시 시도해 주세요."),
          variant: "error",
        });
        return;
      }
      await updateFeedbackForItem(item, "negative", {
        feedbackReason: serializeNegativeFeedbackReason({
          customReason: t(
            "career.dots.menu.block_company_reason",
            "이 회사의 기회는 추천받지 않기로 했어요."
          ),
          item,
          selectedOptions: [],
        }),
      });
      showToast({
        message: t("career.dots.menu.block_company_done", "앞으로 {company}의 기회는 추천하지 않아요.", {
          values: { company },
        }),
        actions: [
          {
            label: t("career.dots.menu.block_company_undo", "되돌리기"),
            onClick: () => {
              void profile.onRemoveBlockedCompany(company);
              void updateFeedbackForItem(item, null);
            },
          },
        ],
      });
    }
  );
  // 저장 on a passed posting: the person takes it after all, and it moves to 진행 상황.
  const savePassedOpportunity = useEventCallback(
    async (item: CareerHistoryOpportunity) => {
      logCareerEvent("click_history_passed_save", {
        roleId: item.roleId,
        opportunityId: item.id,
      });
      const saved = await onUpdateHistoryOpportunitySavedStage(
        item.id,
        "saved",
        item
      );
      if (saved === true)
        showToast({
          message: t("career.dots.passed.saved", "저장한 기회로 옮겼어요."),
        });
    }
  );

  const handleSavedStatusChange = useOpportunityStatusChange({
    update: onUpdateHistoryOpportunitySavedStage,
    navigate: (status, item) => {
      const detailOpen = Boolean(getNormalizedQueryValue(currentRoleQuery));
      // The person stays where they are: a row moves between the page's sections in place, and an open
      // opportunity stays open under its new status. A row that leaves the page says where it went.
      if (detailOpen) {
        updateHistoryLocation("saved", status, {
          mode: "replace",
          roleId: item.roleId,
        });
        return;
      }
      const ended = status === "closed" || status === "hidden";
      if (dotsView === "progress" && ended)
        showToast({
          message: t(
            "career.dots.progress.moved_to_ended",
            "완료로 옮겼어요."
          ),
        });
    },
    openChat: () => openChatTab("click_history_offer"),
  });

  const handlePositiveAction = useEventCallback(
    (item: CareerHistoryOpportunity) => {
      logCareerEvent("click_history_positive");
      if (item.sourceType === "internal") {
        logCareerEvent("view_history_internal_connection_acceptance_modal");
        setInternalConnectionAcceptanceOpportunity(item);
        return;
      }

      return updateFeedbackForItem(item, "positive", {
        ...keptNoticeHold(item),
        savedStage: getDefaultSavedStage(item),
      });
    },
  );

  const handleNegativeAction = useEventCallback(
    (item: CareerHistoryOpportunity) => {
      logCareerEvent("click_history_negative");
      requestNegativeFeedback(item);
    },
  );
  // The way forward from a kept opportunity: accepting what came through Harper, or the apply dialog for a posting.
  const forwardKeptOpportunity = (item: CareerHistoryOpportunity) =>
    item.isInternal ? handlePositiveAction(item) : handleApplyOpportunity(item);

  const handleSubmitNegativePrompt = useCallback(() => {
    if (!negativePromptOpportunity) return;

    logCareerEvent("click_history_submit_negative_reason");
    const feedbackReason = serializeNegativeFeedbackReason({
      customReason: negativePromptCustomReason,
      item: negativePromptOpportunity,
      selectedOptions: negativePromptSelectedOptions,
    });

    updateFeedbackForItem(negativePromptOpportunity, "negative", {
      feedbackReason,
    });
    setNegativePromptOpportunityId(null);
    setNegativePromptSelectedOptions([]);
    setNegativePromptCustomReason("");
  }, [
    negativePromptCustomReason,
    negativePromptOpportunity,
    negativePromptSelectedOptions,
    logCareerEvent,
    updateFeedbackForItem,
  ]);

  const activeDisplayTab: HistoryDisplayTabId =
    dotsView === "passed"
      ? "disliked"
      : dotsView === "progress"
        ? "saved"
        : "new";

  const loadMoreNewOpportunities = useCallback(() => {
    if (!hasMoreNewOpportunities || historyLoadingMore) return;
    void onLoadMoreHistoryOpportunities({ historyTab: "new" });
  }, [
    hasMoreNewOpportunities,
    historyLoadingMore,
    onLoadMoreHistoryOpportunities,
  ]);

  const openModalForItem = useEventCallback((item: CareerHistoryOpportunity) => {
    logCareerEvent("click_history_open_detail");
    const roleId = getOpportunityUrlRoleId(item);

    const scroller = careerPanelScroller(listRoot.current);
    const card = listRoot.current?.querySelector(
      `[data-opportunity-id="${CSS.escape(item.id)}"]`
    );
    if (card && scroller) {
      returnToCard.current = {
        id: item.id,
        tab: activeDisplayTab,
        offset: card.getBoundingClientRect().top - careerScrollerTop(scroller),
      };
    }
    if (activeTab === "archived" && isArchivedOpportunity(item)) {
      updateHistoryLocation("archived", activeSavedStatus, {
        companyDbId: null,
        mode: "push",
        postingRoleId: null,
        roleId,
      });
      return;
    }

    if (isSavedOpportunity(item)) {
      updateHistoryLocation("saved", getSavedOpportunityManagementStatus(item), {
        companyDbId: null,
        mode: "push",
        postingRoleId: null,
        roleId,
      });
      return;
    }

    if (isArchivedOpportunity(item)) {
      updateHistoryLocation("archived", activeSavedStatus, {
        companyDbId: null,
        mode: "push",
        postingRoleId: null,
        roleId,
      });
      return;
    }

    if (isNewOpportunity(item)) {
      updateHistoryLocation("new", activeSavedStatus, {
        companyDbId: null,
        mode: "push",
        postingRoleId: null,
        roleId,
      });
    }
  });

  useEffect(() => {
    const origin = returnToCard.current;
    if (requestedRoleId || !origin) return;
    returnToCard.current = null;
    if (origin.tab !== activeDisplayTab) return;
    const frame = requestAnimationFrame(() => {
      const scroller = careerPanelScroller(listRoot.current);
      const card = listRoot.current?.querySelector(
        `[data-opportunity-id="${CSS.escape(origin.id)}"]`
      );
      if (!scroller || !card) return;
      scroller.scrollTop +=
        card.getBoundingClientRect().top - careerScrollerTop(scroller) - origin.offset;
      card
        .querySelector<HTMLElement>(
          '[role="button"], [data-dots-part="open"]'
        )
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [requestedRoleId, activeDisplayTab]);

  const closeOpportunityModal = useCallback(() => {
    updateHistoryLocation(activeTab, activeSavedStatus, {
      companyDbId: null,
      mode: "replace",
      postingRoleId: null,
      roleId: null,
    });
  }, [activeSavedStatus, activeTab, updateHistoryLocation]);

  const handleInternalDecisionChangeConfirm = useCallback(
    async (request: InternalOpportunityDecisionChangeRequest) => {
      logCareerEvent(
        `click_history_internal_decision_${request.action}_confirm`
      );
      const changed = await onChangeInternalHistoryOpportunityDecision(
        request.item.id,
        request.action,
        request.reason
      );
      if (!changed) return false;

      setInternalDecisionChangeRequest(null);
      if (
        request.action === "revert" &&
        modalOpportunity?.id === request.item.id
      ) {
        closeOpportunityModal();
      }
      return true;
    },
    [
      closeOpportunityModal,
      logCareerEvent,
      modalOpportunity,
      onChangeInternalHistoryOpportunityDecision,
    ]
  );

  const pendingOpportunityIds = useMemo(
    () => new Set(historyUpdatingOpportunityIds),
    [historyUpdatingOpportunityIds]
  );

  const {
    opportunities: listItems,
    hasMore: hasMoreListItems,
    isLoading: listLoading,
    loadMore: loadMoreListItems,
  } = useCareerMobileHistoryOpportunities({
    loadAllProgress: true,
    historyUpdateError,
    enabled: activeTab === "archived",
    activeTab: activeDisplayTab,
    historyLoading,
    historyOpportunities,
    historyOpportunityCounts,
    onLoadMoreHistoryOpportunities,
    onLoadSavedStageHistoryOpportunityPages,
    getHistoryOpportunityPageFilterState,
  });
  const listInitialLoading = listItems.length === 0 && !historyUpdateError && listLoading;

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !hasMoreListItems || listLoading || historyUpdateError) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMoreListItems();
        }
      },
      { rootMargin: "360px 0px" }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [requestedRoleId, activeDisplayTab, hasMoreListItems, listLoading, historyUpdateError, loadMoreListItems]);

  const isConversationCompleted = stage === "completed";
  const isOpportunitySearchActive =
    opportunityRunTriggerPending ||
    Boolean(opportunityRun?.inputLocked) ||
    Boolean(initialSearchStatus);
  const emptyStateVariant: HistoryEmptyStateVariant = isOpportunitySearchActive
    ? "searching"
    : isConversationCompleted
      ? "matching"
      : "onboarding";

  const historyCountsReady =
    historyOpportunityCounts.total > 0 ||
    (!historyLoading && !historyUpdateError);
  const openDotsProgress = () =>
    updateHistoryLocation("saved", "all", { mode: "replace", roleId: null });
  // Harper is looking for new opportunities, asked for in the chat or as a routine: they come into 전체.
  const lookingAnyway = !divided?.category && isOpportunitySearchActive;
  const historyNavigation = (
    <CareerDotsOpportunityTabs
      view={dotsView}
      divided={Boolean(divided)}
      start={divided && dotsView === "new" ? <MoreButton of={divided} searching={lookingAnyway} /> : undefined}
      criteriaLabel={divided?.category ? t("career.connections.categories.edit_title", "카테고리 지침") : undefined}
      newCount={historyCountsReady ? historyOpportunityCounts.new : undefined}
      onSelectView={(view) => {
        logCareerEvent(
          view === "reviewed"
            ? "click_reviewed_open"
            : `click_history_tab_${view === "passed" ? "archived" : "new"}`
        );
        // The lists of one page are its views: switching replaces the URL, so back leaves the page.
        if (view === "passed") {
          updateHistoryLocation("archived", "all", {
            mode: "replace",
            roleId: null,
          });
          return;
        }
        updateHistoryLocation("new", "all", {
          mode: "replace",
          reviewed: view === "reviewed" ? "roles" : null,
          roleId: null,
        });
      }}
      onBackToProgress={openDotsProgress}
      onOpenCriteria={() => {
        logCareerEvent("click_dots_recommended_criteria");
        // In a category, what comes into it is its own text.
        if (divided?.category) {
          setEditingCategory(true);
          return;
        }
        // 내 선호 opens with the chat beside it, set to change the criteria: whatever they write next goes to Harper as
        // a change to USER.md's search brief (aboutBrief), as 수정 on 원하는 조건 does.
        if (workspaceNavigation) {
          setComposerReplyTarget({
            kind: "brief",
            title: t("career.profile.context.brief_title", "원하는 조건"),
          });
          workspaceNavigation.navigate("brief");
          workspaceNavigation.openChat();
        } else void router.push("/career/brief");
      }}
      progressTools={
        <>
          {/* 넘긴 기회: the recommendations passed on, one page away from 진행 상황. An icon, named in its tooltip. */}
          <Tooltips text={getDotsPlaceLabels(t).passed} side="bottom">
            <BareButton
              type="button"
              className={dotsIconButton()}
              aria-label={getDotsPlaceLabels(t).passed}
              onClick={() => {
                logCareerEvent("click_history_tab_archived");
                // Pushed: 넘긴 기회 opens over 진행 상황, and back returns there.
                updateHistoryLocation("archived", "all", {
                  mode: "push",
                  roleId: null,
                });
              }}
            >
              <DotsIcon icon={Archive02} variant="control" />
            </BareButton>
          </Tooltips>
          <CareerJobLinkImportButton />
        </>
      }
    />
  );

  const failedQuery =
    detailQuery.isError && !requestedOpportunity
      ? detailQuery
      : timelineQuery.isError && timelineOpportunity
        ? timelineQuery
        : null;
  const detailError = failedQuery ? (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-critical-faded px-3 py-2 text-sm text-critical"
    >
      {t(
        "career.common.career_hook_messages.1uqz7wr",
        "기회를 불러오지 못했습니다."
      )}
      <MuteButton
        size="sm"
        disabled={failedQuery.isFetching}
        onClick={() => void failedQuery.refetch()}
      >
        {t("career.tasks.retry", "다시 불러오기")}
      </MuteButton>
    </div>
  ) : null;

  const dotsPlaces = getDotsPlaceLabels(t, Boolean(divided));
  // Where closing an opportunity leads: the list it belongs to.
  const opportunityBackLabel =
    dotsView === "passed"
      ? dotsPlaces.passed
      : dotsView === "progress"
        ? dotsPlaces.progress
        : dotsView === "reviewed"
          ? dotsPlaces.reviewed
          : dotsPlaces.recommended;

  const missingDetail =
    detailQuery.isSuccess && detailQuery.data === null && !requestedOpportunity && !requestedPostingNotTheirs;
  if (requestedRoleId && (!requestedOpportunity || missingDetail)) {
    return (
      <section className="space-y-4" aria-busy={detailQuery.isFetching}>
        <CareerPageBack
          toParent
          label={opportunityBackLabel}
          onBack={closeOpportunityModal}
        >
          <MuteButton variant="transparent" onClick={closeOpportunityModal}>
            <ArrowLeft aria-hidden className="size-4" />
            {t("career.resources.back", "기회 목록")}
          </MuteButton>
        </CareerPageBack>
        {detailError ??
          (missingDetail ? (
            <p role="status" className="text-sm text-neutral-muted">
              {t(
                "career.api.opportunities.internal_opportunity_not_found",
                "포지션을 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요."
              )}
            </p>
          ) : (
            <Skeleton className="h-24 w-full" />
          ))}
      </section>
    );
  }

  // 살펴본 공고 reads its own data, so it does not wait for the recommendations.
  const dotsReviewedView = dotsView === "reviewed";
  if (historyLoading && activeTab === "new" && !dotsReviewedView) {
    return (
      <div className="flex min-h-full flex-col">
        {historyNavigation}
        <div className={cn(DOTS_RECOMMENDED_PAGE, "grid gap-3")} aria-busy="true">
          <Skeleton className="h-[196px] w-full rounded-[20px]" />
          <Skeleton className="h-[196px] w-full rounded-[20px]" />
          <Skeleton className="h-[196px] w-full rounded-[20px]" />
        </div>
      </div>
    );
  }

  // A posting or company page opened by link shows even before this person has any opportunity.
  if (activeTab === "new" && !divided && !dotsReviewedView && !hasKnownHistoryOpportunities && !historyUpdateError && !requestedPostingRoleId && companyDetailCompanyDbId === null && process.env.NODE_ENV !== "development") {
    return (
      <div className="flex min-h-full flex-col">
        {historyNavigation}
        <CareerDotsRecommendedEmpty
          lastSearchAt={opportunityRun?.completedAt ?? null}
          notStarted={emptyStateVariant === "onboarding"}
          searching={isOpportunitySearchActive}
        />
      </div>
    );
  }

  const showCompanyPage = companyDetailCompanyDbId !== null;
  const showPostingPage = !showCompanyPage && Boolean(requestedPostingRoleId);
  const showReviewedPage =
    activeTab === "new" &&
    !modalOpportunity &&
    !showCompanyPage &&
    !showPostingPage &&
    requestedReviewedTab !== null;
  const showInlineOpportunityPage =
    Boolean(modalOpportunity) || showCompanyPage || showPostingPage || showReviewedPage;
  const companyPageOpportunity = companyPageSourceOpportunity ?? modalOpportunity;
  const companyPageOtherOpportunities = showCompanyPage
    ? sortedOpportunities.filter(
        (item) =>
          item.companyDbId === companyDetailCompanyDbId &&
          item.id !== companyPageOpportunity?.id &&
          !isArchivedOpportunity(item)
      )
    : [];
  return (
    <div ref={listRoot} className="flex min-h-full flex-col">
      {(!showInlineOpportunityPage || showReviewedPage) && historyNavigation}

      <div className="relative flex flex-1 flex-col gap-6">
        <div className="min-w-0 flex-1">
          {!modalOpportunity && detailError}
          {historyUpdateError && (
            <div role="alert" className="mb-4 rounded-md border border-critical/30 bg-critical-faded px-4 py-3 text-sm text-critical">
              {historyUpdateError}
            </div>
          )}

          {activeTab === "new" && !showInlineOpportunityPage && divided ? (
            <>
              <CategoryBar of={divided} />
              <FillLine of={divided} searching={lookingAnyway} />
              {editingCategory && divided.category ? (
                <CategoryWindow category={divided.category} onClose={() => setEditingCategory(false)} onMade={divided.select} />
              ) : null}
            </>
          ) : null}
          {activeTab === "new" && !showInlineOpportunityPage ? (
            <CareerDotsRecommendedList
              // Another category is another list, not the same one with items leaving it.
              key={divided?.category?.name}
              hasMore={divided?.category ? categoryHasMore : hasMoreNewOpportunities}
              items={shownNewItems}
              others={divided?.rows}
              empty={divided && (divided.category || emptyStateVariant !== "onboarding")
                ? <ConnEmpty>{t("career.connections.categories.empty", "아직 온 것이 없어요. 더보기를 누르면 Harper가 찾아봐요.")}</ConnEmpty>
                : undefined}
              lastSearchAt={opportunityRun?.completedAt ?? null}
              loadingMore={historyLoadingMore}
              notStarted={emptyStateVariant === "onboarding"}
              onApply={handleApplyOpportunity}
              onAppliedMyself={markAppliedMyself}
              onBlockCompany={profile ? blockCompany : undefined}
              onLoadMore={loadMoreNewOpportunities}
              onNegative={handleNegativeAction}
              onKeep={handleKeepOpportunity}
              onOpenCompanyInfo={openHistoryCompanyInfo}
              onOpenLink={openHistoryLink}
              onPositive={handlePositiveAction}
              onToggleOpportunity={openModalForItem}
              pendingOpportunityIds={pendingOpportunityIds}
              searching={!divided && isOpportunitySearchActive}
              totalCount={divided?.category ? shownNewItems.length + (categoryHasMore ? 1 : 0) : historyOpportunityCounts.new}
            />
          ) : null}
          {activeTab === "new" && !showInlineOpportunityPage && divided && !divided.category && hasKnownHistoryOpportunities ? (
            <DotsButton
              variant="ghost"
              className="-ml-1 mb-6"
              onClick={() => {
                logCareerEvent("click_reviewed_open");
                updateHistoryLocation("new", "all", { mode: "push", reviewed: "roles", roleId: null });
              }}
            >
              {t("career.connections.categories.looked_at", "Harper가 살펴본 공고")}
              <DotsIcon icon={ArrowRight01} variant="inline" />
            </DotsButton>
          ) : null}

          {showReviewedPage && requestedReviewedTab ? (
            <EvaluatedOptionsPage
              userId={user?.id}
              tab={requestedReviewedTab}
              onChangeTab={(tab) =>
                updateHistoryLocation("new", activeSavedStatus, { mode: "replace", reviewed: tab })
              }
              onOpenPosting={(roleId) => {
                postingPagesPushedRef.current += 1;
                updateHistoryLocation("new", activeSavedStatus, {
                  companyDbId: null,
                  mode: "push",
                  postingRoleId: roleId,
                });
              }}
              onOpenCompany={(companyDbId) => {
                setCompanyDetailOpportunity(null);
                companyPagePushedRef.current = true;
                updateHistoryLocation("new", activeSavedStatus, { companyDbId, mode: "push" });
              }}
              onOpenSaved={() =>
                // Pushed, so going back returns to this page.
                updateHistoryLocation("saved", "saved", { companyDbId: null, mode: "push", postingRoleId: null })
              }
            />
          ) : null}

          {showCompanyPage && companyDetailCompanyDbId !== null ? (
            <CareerCompanyPage
              key={companyDetailCompanyDbId}
              companyDbId={companyDetailCompanyDbId}
              excludeRoleId={companyPageOpportunity?.roleId ?? null}
              backLabel={modalOpportunity?.title ?? opportunityBackLabel}
              fallback={
                companyPageOpportunity
                  ? {
                      description: companyPageOpportunity.companyDescription,
                      logoUrl: companyPageOpportunity.companyLogoUrl,
                      name: companyPageOpportunity.companyName,
                    }
                  : null
              }
              onBack={closeCompanyDetail}
              otherOpportunities={companyPageOtherOpportunities}
              onOpenOpportunity={(item) => {
                companyPagePushedRef.current = false;
                setCompanyDetailOpportunity(null);
                openModalForItem(item);
              }}
            />
          ) : null}

          {showPostingPage && requestedPostingRoleId ? (
            <PostingDetailPage
              key={requestedPostingRoleId}
              roleId={requestedPostingRoleId}
              backLabel={modalOpportunity?.title ?? opportunityBackLabel}
              onApply={handleApplyOpportunity}
              onBack={closePostingPage}
              onOpenCompany={openHistoryCompanyInfo}
              onOpenLink={openUrl}
              onOpenSimilar={openPostingPage}
            />
          ) : null}

          {!showCompanyPage && !showPostingPage && modalOpportunity && activeTab === "new" ? (
            <OpportunityDetailPage
              key={modalOpportunity.id}
              item={modalOpportunity}
              backLabel={opportunityBackLabel}
              mobileBackTarget={mobileBackTarget}
              onBack={closeOpportunityModal}
              onOpenCompany={openHistoryCompanyInfo}
              onOpenLink={(url) => openHistoryLink(modalOpportunity, url)}
              onOpenSimilar={openPostingPage}
              onUpdateTalentMemo={(item, talentMemo) =>
                onUpdateHistoryOpportunityTalentMemo(item.id, talentMemo)
              }
              decision={{
                pending: pendingOpportunityIds.has(modalOpportunity.id),
                onApply: handleApplyOpportunity,
                onAppliedMyself: markAppliedMyself,
                onBlockCompany: profile ? blockCompany : undefined,
                onKeep: handleKeepOpportunity,
                onNegative: handleNegativeAction,
                onPositive: handlePositiveAction,
              }}
            />
          ) : null}

          {!showCompanyPage && !showPostingPage && modalOpportunity && activeTab !== "new" && (
            <HistoryOpportunityInlinePage
              key={modalOpportunity.id}
              timelineError={detailError}
              item={modalOpportunity}
              onOpenSimilar={openPostingPage}
              onOpenChat={() => openChatTab("click_history_apply_with_harper")}
              pending={pendingOpportunityIds.has(modalOpportunity.id)}
              savedStatus={getCareerOpportunityManagementStatus(modalOpportunity)}
              onBack={closeOpportunityModal}
              backLabel={opportunityBackLabel}
              onStartMockInterview={
                onStartCallMode
                  ? async (request) => {
                      const started = await onStartCallMode(request);
                      if (started) openChatTab("start_mock_interview");
                      return started;
                    }
                  : undefined
              }
              onOpenCompanyInfo={openHistoryCompanyInfo}
              onOpenLink={(url) => openHistoryLink(modalOpportunity, url)}
              onApply={() => handleApplyOpportunity(modalOpportunity)}
              onInternalDecisionAction={(action) =>
                setInternalDecisionChangeRequest({
                  action,
                  item: modalOpportunity,
                })
              }
              onSavedStatusChange={(status) =>
                handleSavedStatusChange(modalOpportunity, status)
              }
              onUpdateTalentMemo={(item, talentMemo) =>
                onUpdateHistoryOpportunityTalentMemo(item.id, talentMemo)
              }
              onKeepDecision={(action) => {
                if (action === "accept") handlePositiveAction(modalOpportunity);
                else if (action === "decline")
                  handleNegativeAction(modalOpportunity);
              }}
            />
          )}

          {dotsView === "progress" && !showInlineOpportunityPage ? <ConnectionProgress /> : null}
          {dotsView === "progress" && !showInlineOpportunityPage ? (
            <CareerDotsProgressBoard
              stage={
                activeSavedStatus === "saved" ||
                activeSavedStatus === "applied" ||
                activeSavedStatus === "connected" ||
                activeSavedStatus === "offer"
                  ? activeSavedStatus
                  : // An older address for what ended opens 완료 on 종료.
                    activeSavedStatus === "closed" || activeSavedStatus === "hidden"
                    ? "offer"
                    : "all"
              }
              onStageChange={(stage) =>
                // A filter of the same page: replaced, so back still leaves 진행 상황.
                updateHistoryLocation("saved", stage, {
                  mode: "replace",
                  roleId: null,
                })
              }
              pendingOpportunityIds={pendingOpportunityIds}
              onForward={forwardKeptOpportunity}
              onOpenDetail={openModalForItem}
              onOpenRole={(roleId) =>
                updateHistoryLocation("saved", "all", {
                  companyDbId: null,
                  mode: "push",
                  postingRoleId: null,
                  roleId,
                })
              }
              onOpenRecommended={() => {
                logCareerEvent("click_history_tab_new");
                updateHistoryLocation("new", "all", {
                  mode: "push",
                  reviewed: null,
                  roleId: null,
                });
              }}
              onStatusChange={handleSavedStatusChange}
              onInternalDecisionAction={handleInternalDecisionAction}
              onOpenLink={openHistoryLink}
            />
          ) : null}

          {dotsView === "passed" &&
          !showInlineOpportunityPage ? (
            <div className={DOTS_PROGRESS_PAGE}>
              {listInitialLoading ? (
                <div className="grid" aria-busy="true">
                  <Skeleton className="h-[68px] w-full rounded-[12px]" />
                  <Skeleton className="h-[68px] w-full rounded-[12px]" />
                  <Skeleton className="h-[68px] w-full rounded-[12px]" />
                </div>
              ) : (
                <DotsPassedList
                  items={listItems}
                  pendingOpportunityIds={pendingOpportunityIds}
                  onOpenDetail={openModalForItem}
                  onSave={savePassedOpportunity}
                  onRevert={(item) =>
                    handleInternalDecisionAction(item, "revert")
                  }
                />
              )}
              {!listItems.length &&
              !listInitialLoading &&
              !historyUpdateError ? (
                <p className={cn(DOTS_QUIET_LINE, "py-0")}>
                  {t("career.dots.passed.empty", "넘긴 기회가 없어요.")}
                </p>
              ) : null}
              {hasMoreListItems ? (
                <DotsLoadMore
                  ref={loadMoreSentinelRef}
                  loading={listLoading}
                  onLoadMore={loadMoreListItems}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {externalApplyOpportunity ? (
        <ExternalOpportunityApplyModal
          key={externalApplyOpportunity.id}
          item={externalApplyOpportunity}
          pending={pendingOpportunityIds.has(externalApplyOpportunity.id)}
          error={historyUpdateError}
          onClose={() => setExternalApplyOpportunity(null)}
          onSave={(savedStage, via) => {
            logCareerEvent(
              savedStage === "applied"
                ? "click_history_external_apply_directly"
                : via === "direct"
                  ? // 직접 지원하기: the posting opened and the opportunity was kept; nothing says they applied.
                    "click_history_external_apply_open_posting"
                  : "click_history_external_apply_with_harper",
              {
                roleId: externalApplyOpportunity.roleId,
                opportunityId: externalApplyOpportunity.id,
              }
            );
            return onUpdateHistoryOpportunitySavedStage(
              externalApplyOpportunity.id,
              savedStage,
              externalApplyOpportunity
            );
          }}
          onApplied={() => updateHistoryLocation("saved", "applied", {
            postingRoleId: null,
            roleId: getOpportunityUrlRoleId(externalApplyOpportunity),
          })}
          onOpenLink={(url) => openHistoryLink(externalApplyOpportunity, url)}
          onOpenChat={() => openChatAfterHarperRequest(externalApplyOpportunity)}
        />
      ) : null}

      <InternalConnectionAcceptanceModal
        item={internalConnectionAcceptanceOpportunity}
        // #4: someone who came in from a candidate mail asks for that Role's introduction without the interview
        // first; accepting closes the interview as 임의 종료 does, so every later step sees a finished onboarding.
        isOnboardingComplete={isCareerOnboardingComplete || interviewSkippedForGtmMail}
        interviewSkipped={interviewSkippedForGtmMail}
        pending={
          internalConnectionAcceptanceOpportunity
            ? pendingOpportunityIds.has(
                internalConnectionAcceptanceOpportunity.id
              )
            : false
        }
        callPending={Boolean(callStartPending)}
        onClose={() => setInternalConnectionAcceptanceOpportunity(null)}
        onAccept={async (feedbackReason) => {
          if (!internalConnectionAcceptanceOpportunity) return;
          logCareerEvent("click_history_submit_internal_connection_acceptance");
          if (interviewSkippedForGtmMail) {
            // The same completion as 임의 종료; the introduction is asked only once it went through.
            const completed = await onForceCompleteOnboarding?.();
            if (!completed) return false;
          }
          return updateFeedbackForItem(
            internalConnectionAcceptanceOpportunity,
            "positive",
            {
              feedbackReason,
              savedStage: getDefaultSavedStage(
                internalConnectionAcceptanceOpportunity
              ),
            }
          );
        }}
        onStartChat={startOnboardingChatFromGate}
        onStartCall={startOnboardingCallFromGate}
      />

      <HistoryNegativeFeedbackModal
        item={negativePromptOpportunity}
        customReason={negativePromptCustomReason}
        selectedOptions={negativePromptSelectedOptions}
        pending={
          negativePromptOpportunity
            ? pendingOpportunityIds.has(negativePromptOpportunity.id)
            : false
        }
        onChangeCustomReason={setNegativePromptCustomReason}
        onToggleOption={toggleNegativeFeedbackOption}
        onClose={() => {
          setNegativePromptOpportunityId(null);
          setNegativePromptSelectedOptions([]);
          setNegativePromptCustomReason("");
        }}
        onSubmit={handleSubmitNegativePrompt}
      />

      {internalDecisionChangeRequest ? (
        <InternalOpportunityDecisionChangeModal
          error={historyUpdateError}
          request={internalDecisionChangeRequest}
          onClose={() => setInternalDecisionChangeRequest(null)}
          onConfirm={handleInternalDecisionChangeConfirm}
        />
      ) : null}
    </div>
  );
};

export default React.memo(CareerHistoryPanel);
