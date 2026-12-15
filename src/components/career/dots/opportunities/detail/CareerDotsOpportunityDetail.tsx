import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { Loader2 } from "lucide-react";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowRight01 } from "@/components/animate-ui/icons/hugeicons/arrow-right-01";
import { Bookmark } from "@/components/animate-ui/icons/hugeicons/bookmark";
import { BookmarkCheck } from "@/components/animate-ui/icons/hugeicons/bookmark-check";
import { MessageCircleMore } from "@/components/animate-ui/icons/hugeicons/message-circle-more";
import { MoreHorizontal } from "@/components/animate-ui/icons/hugeicons/more-horizontal";
import { SquareArrowOutUpRight } from "@/components/animate-ui/icons/hugeicons/square-arrow-out-up-right";
import {
  ActionDropdown,
  ActionDropdownItem,
  ActionDropdownSeparator,
} from "@/components/ui/action-dropdown";
import { BareButton } from "@/components/ui/button";
import { DropdownMenuLabel } from "@/components/ui/dropdown-menu";
import RichText from "@/components/ui/rich-text";
import { useCareerCompanyContacts } from "@/hooks/career/useCareerCompanyContacts";
import { useCareerCompanyProfile } from "@/hooks/career/useCareerCompanyProfile";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatEstimatedAnnualSalary } from "@/lib/career/estimatedSalary";
import { stripSentenceSourceLinks } from "@/lib/career/companies/sourceLinks";
import type { CareerInternalOpportunityDecisionAction } from "@/lib/career/internalOpportunityDecision";
import { OpportunityType } from "@/lib/opportunityType";
import { useBrowserSessionOpener } from "../../../BrowserSessionDock";
import { useOptionalCareerChatPanelContext } from "../../../CareerChatPanelContext";
import {
} from "../../../CareerHistoryPanel";
import { useCareerWorkspaceNavigation } from "../../../CareerWorkspaceNavigationContext";
import MockInterviewStart from "../../../MockInterviewStart";
import UpcomingAppointments from "../../../UpcomingAppointments";
import { careerApplicationsOf } from "../../../chat/CareerApplicationProgressPanel";
import {
  careerFormSeenKey,
  useCareerFormPanel,
} from "../../../chat/CareerFormPanel";
import {
  CompanyJobsSection,
  useCareerCompanyDetail,
} from "../../../company/CareerCompanyPage";
import CompanyFactsGrid from "../../../company/CompanyFactsGrid";
import ApplicationPreparationSteps, {
  useApplicationReviewByRole,
} from "../../../history/ApplicationPreparationSteps";
import { getHistoryOpportunityActionRules } from "../../../history/HistoryOpportunityDetailActions";
import OpportunityAgentMessages from "../../../history/OpportunityAgentMessages";
import { useOpportunityAsk } from "../../../history/OpportunityAskActions";
import {
  getOpportunityCompanyTarget,
  useOpportunityCompanySummary,
} from "../../../history/OpportunityCompanySummary";
import OpportunityPendingTasks from "../../../history/OpportunityPendingTasks";
import OpportunityPreferenceFit from "../../../history/OpportunityPreferenceFit";
import { OpportunityReviews } from "../../../history/OpportunityReviews";
import OpportunitySharedMaterials from "../../../history/OpportunitySharedMaterials";
import RoleSummaryBody from "../../../history/RoleSummaryBody";
import SimilarOpportunities from "../../../history/SimilarOpportunities";
import {
  TalentRoleActivityLog,
  TalentRoleMemo,
} from "../../../history/TalentRoleActivityTimeline";
import {
  getExternalOpportunityApplyLabel,
  getExternalOpportunityLabel,
  isCompanyOpportunity,
  isHiringPostOpportunity,
} from "../../../history/hiringPost";
import { formatOpportunityPostingDate } from "../../../history/opportunityPostingStatus";
import {
  canChangeCareerOpportunityManagementStatus,
  getSavedOpportunityManagementStatus,
  type CareerOpportunityManagementStatus,
} from "../../../history/savedOpportunityStatus";
import {
  getCareerNegativeActionLabel,
  getCareerOpportunityTypeLabel,
  getCareerPositiveActionLabel,
} from "../../../opportunityTypeMeta";
import type {
  CareerCallStartRequest,
  CareerHistoryOpportunity,
  CareerOpportunitySavedStage,
} from "../../../types";
import { CompanyLogo } from "../../../watchlist/CompanyLogo";
import { CareerPanelIdentity } from "../../CareerDotsPanelChrome";
import { dotsPop, dotsRise } from "../../motion";
import {
  canBlockDotsCompany,
  canMarkDotsApplied,
  canShareDotsOpportunity,
  DotsAppliedMyselfItem,
  DotsBlockCompanyItem,
  DotsShareItem,
} from "../DotsOpportunityMenu";
import { DotsLogo } from "../DotsLogo";
import {
  DOTS_SETTABLE_STAGES,
  getDotsOpportunityName,
  getDotsSourceLinkLabel,
  getDotsStageLabel,
} from "../labels";
import { getLatestMemo, getOpportunityFacts } from "../opportunityCardText";
import { getCardDeadline } from "../opportunityFacts";
import CareerDotsApplicationSteps from "./CareerDotsApplicationSteps";
import { getDetailStatusLabel } from "./detailLabels";
import {
  getAppliedActor,
  getOpportunityDetailStatus,
  type OpportunityDetailStatus,
} from "./opportunityDetailStatus";
import { useDetailSections } from "./useDetailSections";

type OpportunityAction = (item: CareerHistoryOpportunity) => unknown;

/**
 * The answers to an opportunity the person has not kept yet: a recommendation, or a posting opened on its own.
 * Each button shows only when its handler is given.
 */
export type CareerDotsOpportunityDecision = {
  pending: boolean;
  /** The person already kept it: 저장 reads as done. */
  saved?: boolean;
  /** 지원하기 or 연락하기 for an outside opportunity. */
  onApply?: OpportunityAction;
  /** An outside opportunity: keep it (관심 있어요). A Harper connection: accept it. */
  onPositive?: OpportunityAction;
  /** A Harper connection: keep it and decide later. */
  onKeep?: OpportunityAction;
  onNegative?: OpportunityAction;
  /** 이미 지원했어요 (⋯): they applied outside Harper; it moves to 진행 상황 as 지원함. */
  onAppliedMyself?: OpportunityAction;
  /** 이 회사 추천 안 받기 (⋯): the company goes on the excluded companies and this recommendation is passed. */
  onBlockCompany?: OpportunityAction;
};

export type CareerDotsOpportunityDetailProps = {
  item: CareerHistoryOpportunity;
  /** The page's one way back (CareerPageBack around theme A's own control). */
  back: ReactNode;
  className?: string;
  /** A posting opened on its own: until the person keeps it, it has no state of theirs to show. */
  posting?: boolean;
  pending?: boolean;
  /** Shown as an alert under the action bar (a save that failed). */
  error?: string;
  decision?: CareerDotsOpportunityDecision;
  /** Buttons a caller built itself; drawn in the bar as they are when `decision` is not given. */
  legacyActions?: ReactNode;
  savedStatus?: CareerOpportunityManagementStatus;
  timelineError?: ReactNode;
  onApply?: () => void;
  onInternalDecisionAction?: (
    action: CareerInternalOpportunityDecisionAction
  ) => void;
  onKeepDecision?: (action: "accept" | "decline") => void;
  onOpenChat?: () => void;
  onOpenCompany?: (item: CareerHistoryOpportunity) => void;
  onOpenLink: (url: string) => void;
  onOpenSimilar?: (item: CareerHistoryOpportunity) => void;
  onSavedStatusChange?: (value: CareerOpportunityManagementStatus) => void;
  onStartMockInterview?: (
    request: CareerCallStartRequest
  ) => boolean | Promise<boolean>;
  onUpdateTalentMemo?: (
    item: CareerHistoryOpportunity,
    talentMemo: string | null
  ) => void | Promise<void>;
};

/** A long posting or company overview shows this much before 더보기. */
const COLLAPSED_HEIGHT = 320;
const SECTION_IDS = ["progress", "why", "company", "role"] as const;
type SectionId = (typeof SECTION_IDS)[number];

/** The page's blocks rise in one after another; six of them take 100ms in all. */
const PAGE_ENTER: Variants = {
  initial: {},
  animate: { transition: { staggerChildren: 0.02 } },
};

const STATUS_TONE: Partial<Record<OpportunityDetailStatus, string>> = {
  needs_you: "attention",
  preparing: "live",
  offer: "positive",
  ended: "quiet",
  passed: "quiet",
};

/** Long text shown up to a height, with its own way to open the rest. */
function DetailExpandable({ children }: { children: ReactNode }) {
  const t = useCareerT();
  const id = useId();
  const innerRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [tall, setTall] = useState(false);

  useEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    const observer = new ResizeObserver(() =>
      setTall(inner.scrollHeight > COLLAPSED_HEIGHT + 64)
    );
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="career-dots-detail-expandable">
      <div
        id={id}
        className="career-dots-detail-expandable-clip"
        data-clipped={tall && !expanded ? "" : undefined}
        onFocusCapture={(event) => {
          // A link below the fold that takes focus opens the rest, so it is never focused out of sight.
          if (
            tall &&
            !expanded &&
            event.target.getBoundingClientRect().bottom >
              event.currentTarget.getBoundingClientRect().bottom
          ) {
            setExpanded(true);
          }
        }}
      >
        <div ref={innerRef} className="career-dots-detail-expandable-inner">
          {children}
        </div>
      </div>
      {tall ? (
        <BareButton
          type="button"
          className="career-dots-detail-text-button"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? t(
                "career.history.opportunity_recommendation_preview.collapse",
                "접기"
              )
            : t(
                "career.history.opportunity_recommendation_preview.show_more",
                "더보기"
              )}
        </BareButton>
      ) : null}
    </div>
  );
}

/** One titled block of the page. It takes no room while its body is empty (CSS), so late content needs no flag. */
function DetailSection({
  id,
  title,
  children,
}: {
  id: SectionId | "memo";
  title: string;
  children: ReactNode;
}) {
  return (
    <motion.section
      variants={dotsRise}
      className="career-dots-detail-section"
      data-detail-section={id}
      aria-label={title}
    >
      <h2 className="career-dots-detail-heading">{title}</h2>
      <div className="career-dots-detail-body">{children}</div>
    </motion.section>
  );
}

/**
 * An opportunity's own page in theme B: one design whatever state the opportunity is in. A header that says what
 * it is and where it stands, one bar of actions that stays in reach, then a single scroll of the person's memo,
 * what is in flight, why Harper picked it, the company, the role and similar opportunities, each only when it has
 * something to show.
 */
export default function CareerDotsOpportunityDetail({
  item,
  back,
  className,
  posting = false,
  pending = false,
  error,
  decision,
  legacyActions,
  savedStatus,
  timelineError,
  onApply,
  onInternalDecisionAction,
  onKeepDecision,
  onOpenChat,
  onOpenCompany,
  onOpenLink,
  onOpenSimilar,
  onSavedStatusChange,
  onStartMockInterview,
  onUpdateTalentMemo,
}: CareerDotsOpportunityDetailProps) {
  const t = useCareerT();
  const { locale } = useMessages();
  const reducedMotion = useReducedMotion();
  const chat = useOptionalCareerChatPanelContext();
  const navigation = useCareerWorkspaceNavigation();
  const { ask, canAsk } = useOpportunityAsk(item);
  const logCareerEvent = useCareerLogEvent();
  const [renderedAt] = useState(Date.now);
  const [memoOpened, setMemoOpened] = useState(false);
  const focusMemo = useRef(false);
  const { rootRef, stickyRef, stuck } = useDetailSections(SECTION_IDS);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      rootRef.current?.focus({ preventScroll: true });
      rootRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [item.id, rootRef]);

  const internal = item.isInternal || item.sourceType === "internal";
  const companyOpportunity = isCompanyOpportunity(item);
  const companyDbId = item.companyDbId ?? null;

  // The company: its directory entry when it has one, else what its workspace holds, read through the opportunity.
  const profileQuery = useCareerCompanyProfile(
    companyDbId,
    getOpportunityCompanyTarget(item)
  );
  const detailQuery = useCareerCompanyDetail(companyDbId);
  const summaryQuery = useOpportunityCompanySummary(item, !companyDbId);
  const contactsQuery = useCareerCompanyContacts(
    companyOpportunity ? item.roleId : null
  );
  const company = detailQuery.data ?? null;
  const contacts = contactsQuery.data ?? [];
  const companyName = company?.name ?? item.companyName;
  const logoUrl = company?.logoUrl ?? item.companyLogoUrl ?? null;
  const companyDescription =
    company?.shortDescription ??
    (item.companyDescription && item.companyDescription.length <= 160
      ? item.companyDescription
      : null);
  const companyOverview = companyDbId
    ? ""
    : stripSentenceSourceLinks(summaryQuery.data?.markdown ?? "").trim();
  const canOpenCompany = Boolean(
    onOpenCompany &&
    (item.companyDbId || item.companyHomepageUrl || item.companyLinkedinUrl)
  );
  const openCompany = canOpenCompany ? () => onOpenCompany?.(item) : undefined;

  // Where it stands: Harper's application in this conversation, Harper's own submission record, the stage.
  const work = useCareerOpenForms(chat?.conversationId ?? null);
  // An application is filed under the role's id; an older one, under the opportunity's own (as on 진행 상황).
  const applications = careerApplicationsOf(work.data);
  const application =
    applications.find((candidate) => candidate.id === item.roleId) ??
    applications.find((candidate) => candidate.id === item.id) ??
    null;
  const kept = item.feedback === "positive" || item.feedback === "keep";
  const { query: reviewQuery } = useApplicationReviewByRole(item.roleId, kept);
  const state = getOpportunityDetailStatus({
    feedback: item.feedback,
    stage: getSavedOpportunityManagementStatus(item),
    internal,
    application,
    harperSubmitted: reviewQuery.data?.submissionState === "confirmed",
    appliedActor: getAppliedActor(item.talentRoleActivities),
  });
  const { status } = state;
  // Theirs to follow: kept, answered, or with something of Harper's under way. A bare recommendation is not.
  const tracked = status !== "recommended";
  const now = work.dataUpdatedAt || renderedAt;

  const rules = getHistoryOpportunityActionRules(item);
  const managementStatus = savedStatus ?? rules.status;
  const canChangeStatus =
    Boolean(onSavedStatusChange) &&
    canChangeCareerOpportunityManagementStatus(item);

  const openChat = () => (onOpenChat ?? navigation?.openChat)?.();
  const formPanel = useCareerFormPanel();
  const need = status === "needs_you" ? state.need : undefined;
  const openForm =
    need?.kind === "answer_form"
      ? work.data?.forms.find((form) => form.formId === need.formId)
      : undefined;
  const openBrowser = useBrowserSessionOpener(
    need?.kind === "open_browser" ? need.sessionId : null
  );

  // Header.
  const typeLabel = internal
    ? item.opportunityType === OpportunityType.IntroRequest
      ? getCareerOpportunityTypeLabel(item.opportunityType, t)
      : t(
          "career.history.new_opportunity_list.internal_connection_label",
          "Harper 연결"
        )
    : companyOpportunity || isHiringPostOpportunity(item)
      ? getExternalOpportunityLabel(item, t)
      : null;
  // Closed, or when it closes, in the list cards' words and colors.
  const cardDeadline = getCardDeadline(item, locale, t, renderedAt);
  const deadline =
    rules.expired && cardDeadline?.tone !== "critical"
      ? {
          label: t("career.history.posting.closed", "마감됨"),
          tone: "critical" as const,
        }
      : cardDeadline;
  const facts = getOpportunityFacts(item, locale, t, company?.employeeCountRange);
  // A recommendation says nothing here: being in 추천 is not a status of its own.
  const showStatus = status !== "recommended";

  // Links out.
  const postingUrl = companyOpportunity
    ? null
    : (item.externalJdUrl ?? item.href);
  const postedDate = formatOpportunityPostingDate(item.postedAt, locale);

  // The action bar: one black button at most, two quiet ones at most, the rest under the menu.
  const busy = pending || Boolean(decision?.pending);
  const positiveLabel = getCareerPositiveActionLabel(item.opportunityType, t);
  const applyLabel = getExternalOpportunityApplyLabel(item, t);
  const askLabel = t("career.dots.opportunities.ask", "질문");
  const spinner = busy ? (
    <Loader2 aria-hidden className="animate-spin" />
  ) : null;
  const primaryButton = (label: string, onClick: () => void) => (
    <BareButton
      type="button"
      className="career-dots-button"
      data-variant="primary"
      disabled={busy}
      onClick={onClick}
    >
      {spinner}
      {label}
    </BareButton>
  );
  const quietButton = (label: string, onClick: () => void) => (
    <BareButton
      type="button"
      className="career-dots-button"
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </BareButton>
  );

  let primary: ReactNode = null;
  let secondary: ReactNode = null;
  /** 넘기기, one of a recommendation's answers. */
  let pass: (() => void) | undefined;

  if (decision) {
    const {
      onApply: apply,
      onKeep: keep,
      onNegative: negative,
      onPositive: positive,
    } = decision;
    const accept = internal ? positive : apply;
    const save = internal ? keep : positive;
    // An outside posting that has closed, or that the person already applied to, has nothing left to apply to.
    if (accept && (internal || rules.canApply)) {
      primary = primaryButton(
        internal ? positiveLabel : applyLabel,
        () => void accept(item)
      );
    }
    if (save) {
      secondary = (
        <BareButton
          type="button"
          className="career-dots-opp-action"
          disabled={busy || decision.saved}
          onClick={() => void save(item)}
        >
          {decision.saved ? (
            <BookmarkCheck size={18} />
          ) : (
            <Bookmark size={18} />
          )}
          {decision.saved
            ? getDetailStatusLabel("saved", t)
            : t("career.dots.opportunities.keep", "저장")}
        </BareButton>
      );
    }
    if (negative) pass = () => void negative(item);
  } else if (legacyActions) {
    primary = <div className="career-dots-detail-legacy">{legacyActions}</div>;
  } else if (rules.isInternal) {
    if (rules.awaitsKeepDecision && onKeepDecision) {
      if (rules.canAcceptKeep)
        primary = primaryButton(positiveLabel, () => onKeepDecision("accept"));
      secondary = quietButton(t("career.history.keep.decline", "거절"), () =>
        onKeepDecision("decline")
      );
    } else if (
      status === "passed" &&
      rules.canRevert &&
      onInternalDecisionAction
    ) {
      primary = quietButton(
        t(
          "career.history.internal_decision_actions.revert",
          "새 기회로 되돌리기"
        ),
        () => onInternalDecisionAction("revert")
      );
    }
  } else if (status === "ended" || status === "passed") {
    if (canChangeStatus && onSavedStatusChange) {
      const restore = t("career.dots.detail.restore", "다시 저장");
      // A closed posting can still come back to 저장함; it just does not ask for it in black.
      primary = rules.expired
        ? quietButton(restore, () => onSavedStatusChange("saved"))
        : primaryButton(restore, () => onSavedStatusChange("saved"));
    }
  } else if (status === "needs_you") {
    primary =
      need?.kind === "answer_form"
        ? primaryButton(t("career.dots.detail.answer", "답하기"), () => {
            if (formPanel && openForm) {
              formPanel.open({
                formIds: [openForm.formId],
                grouped: false,
                openedFor: [careerFormSeenKey(chat?.user?.id, openForm)],
              });
            } else openChat();
          })
        : need?.kind === "open_browser" && openBrowser
          ? primaryButton(
              t("career.dots.detail.open_browser", "브라우저 열기"),
              () => {
                openBrowser();
                openChat();
              }
            )
          : need?.kind === "see_chat"
            ? primaryButton(
                t("career.dots.detail.see_chat", "채팅에서 보기"),
                openChat
              )
            : need?.kind === "reply_in_chat"
              ? primaryButton(
                  t("career.dots.detail.reply_in_chat", "채팅에서 답하기"),
                  openChat
                )
              : primaryButton(
                  t("career.dots.detail.continue_in_chat", "채팅에서 이어가기"),
                  openChat
                );
  } else if (status === "saved" || status === "recommended") {
    if (rules.canApply && onApply) primary = primaryButton(applyLabel, onApply);
  }

  // Once it is out, the next thing to do is the interview.
  const mockInterview =
    !decision &&
    !legacyActions &&
    onStartMockInterview &&
    (status === "applied" || status === "in_progress") ? (
      <MockInterviewStart
        item={item}
        onStart={onStartMockInterview}
        renderTrigger={({ disabled, onClick }) => (
          <BareButton
            type="button"
            className="career-dots-button"
            data-variant="primary"
            disabled={disabled}
            onClick={() => {
              logCareerEvent("click_history_role_action_mock_interview", {
                roleId: item.roleId,
                ...(item.companyDbId != null
                  ? { companyId: item.companyDbId }
                  : {}),
              });
              onClick();
            }}
          >
            {t("career.dots.detail.mock_interview", "면접 연습하기")}
          </BareButton>
        )}
      />
    ) : null;

  const managed = !decision && !legacyActions;
  const statusOptions: readonly CareerOpportunitySavedStage[] =
    managed && canChangeStatus && status !== "passed"
      ? DOTS_SETTABLE_STAGES
      : [];
  const canShelve =
    managed &&
    !rules.isInternal &&
    Boolean(onSavedStatusChange) &&
    !rules.setAside &&
    (status === "saved" || status === "needs_you" || status === "preparing");
  const canRevertInMenu =
    managed &&
    rules.canRevert &&
    Boolean(onInternalDecisionAction) &&
    status !== "passed";
  const canStop =
    managed && rules.canStopProcess && Boolean(onInternalDecisionAction);
  const manageItems = canShelve || canRevertInMenu || canStop;
  // 이미 지원했어요 on a recommendation; a kept opportunity says it with 상태 바꾸기.
  const appliedItem =
    status === "recommended" && canMarkDotsApplied(item, decision?.onAppliedMyself);
  // 공유하기 makes a public page of the posting, so a posting that is not the person's yet can be shared too.
  const blockItem =
    status === "recommended" && canBlockDotsCompany(item, decision?.onBlockCompany);
  const linkItems = appliedItem || blockItem || canShareDotsOpportunity(item);
  // The memo stands at the top of what the person kept or wrote on; on anything else ⋯ opens it.
  const showMemo =
    Boolean(onUpdateTalentMemo) &&
    (kept || memoOpened || getLatestMemo(item) !== null);
  const memoItem = Boolean(onUpdateTalentMemo) && !showMemo;
  const memoLabel = t("career.dots.detail.section.memo", "메모");
  const hasMenu =
    statusOptions.length > 0 || manageItems || memoItem || linkItems;

  // Nothing for the person to do while Harper works: the bar says so where the button would be.
  const live =
    status === "preparing" ? (
      <p className="career-dots-detail-live" role="status">
        <span className="career-dots-detail-live-dot" aria-hidden />
        {t(
          "career.dots.detail.preparing_line",
          "Harper가 지원서를 준비하고 있어요 · {step}/3",
          {
            values: { step: state.step ?? 1 },
          }
        )}
      </p>
    ) : null;

  const askButton = canAsk ? (
    <BareButton
      type="button"
      className="career-dots-opp-action"
      onClick={() => {
        // The question starts in the composer, about this opportunity; the chat comes forward to take it.
        if (ask()) (navigation?.openChat ?? onOpenChat)?.();
      }}
    >
      <MessageCircleMore size={18} />
      {askLabel}
    </BareButton>
  ) : null;

  const passButton = pass ? (
    <BareButton
      type="button"
      className="career-dots-opp-action"
      disabled={busy}
      onClick={pass}
    >
      <Cancel01 size={18} />
      {internal
        ? getCareerNegativeActionLabel(item.opportunityType, t)
        : t("career.dots.opportunities.pass", "넘기기")}
    </BareButton>
  ) : null;

  const menu = hasMenu ? (
    <ActionDropdown
      align="end"
      contentClassName="career-dots-detail-menu"
      onCloseAutoFocus={(event) => {
        if (!focusMemo.current) return;
        // 메모 was chosen: the field takes the focus the menu would give back to its button.
        focusMemo.current = false;
        event.preventDefault();
        rootRef.current
          ?.querySelector<HTMLElement>(".career-dots-detail-memo-input")
          ?.focus();
      }}
      trigger={
        <BareButton
          type="button"
          className="career-dots-icon-button career-dots-detail-more"
          aria-label={t("career.dots.menu.more", "{name} 더 보기", {
            values: { name: getDotsOpportunityName(item) },
          })}
        >
          <MoreHorizontal size={20} />
        </BareButton>
      }
    >
      {statusOptions.length > 0 ? (
        <>
          <DropdownMenuLabel className="career-dots-detail-menu-label">
            {t("career.dots.menu.change_status", "상태 바꾸기")}
          </DropdownMenuLabel>
          {statusOptions.map((stage) => (
            <ActionDropdownItem
              key={stage}
              selected={managementStatus === stage}
              disabled={busy}
              onSelect={() => {
                if (managementStatus !== stage) onSavedStatusChange?.(stage);
              }}
            >
              {getDotsStageLabel(stage, t)}
            </ActionDropdownItem>
          ))}
        </>
      ) : null}
      {statusOptions.length > 0 && (manageItems || memoItem || linkItems) ? (
        <ActionDropdownSeparator />
      ) : null}
      {canShelve ? (
        <ActionDropdownItem
          disabled={busy}
          onSelect={() => onSavedStatusChange?.("hidden")}
        >
          <span className="career-dots-detail-menu-text">
            {getDotsStageLabel("hidden", t)}
            <span>
              {t("career.dots.detail.shelve_hint", "끝난 기회로 옮겨요")}
            </span>
          </span>
        </ActionDropdownItem>
      ) : null}
      {canRevertInMenu ? (
        <ActionDropdownItem
          disabled={busy}
          onSelect={() => onInternalDecisionAction?.("revert")}
        >
          {t(
            "career.history.internal_decision_actions.revert",
            "새 기회로 되돌리기"
          )}
        </ActionDropdownItem>
      ) : null}
      {canStop ? (
        <ActionDropdownItem
          tone="danger"
          disabled={busy}
          onSelect={() => onInternalDecisionAction?.("stop_process")}
        >
          {t("career.history.internal_decision_actions.stop", "진행 중단하기")}
        </ActionDropdownItem>
      ) : null}
      {manageItems && (memoItem || linkItems) ? (
        <ActionDropdownSeparator />
      ) : null}
      {memoItem ? (
        <ActionDropdownItem
          onSelect={() => {
            focusMemo.current = true;
            setMemoOpened(true);
          }}
        >
          {memoLabel}
        </ActionDropdownItem>
      ) : null}
      {/* The same items as the lists' menus; the original posting is linked above the posting on this page. */}
      {appliedItem ? (
        <DotsAppliedMyselfItem
          item={item}
          disabled={busy}
          onAppliedMyself={decision?.onAppliedMyself}
        />
      ) : null}
      {blockItem ? (
        <DotsBlockCompanyItem
          item={item}
          disabled={busy}
          onBlockCompany={decision?.onBlockCompany}
        />
      ) : null}
      <DotsShareItem item={item} />
    </ActionDropdown>
  ) : null;

  const lead = primary ?? mockInterview;
  const hasBar = Boolean(
    lead || secondary || live || askButton || passButton || menu
  );

  // Sections.
  const thought = [
    item.recommendationSummary?.trim(),
    item.recommendationNote?.trim() !== item.recommendationSummary?.trim()
      ? item.recommendationNote?.trim()
      : null,
  ].filter((value): value is string => Boolean(value));
  const reasons = item.recommendationReasons.filter((reason) => reason.trim());
  const concerns = (item.recommendationConcerns ?? []).filter((concern) =>
    concern.trim()
  );
  const hasFit = (item.preferenceFit ?? []).some((fit) => fit.note.trim());
  const hasSummary = Boolean(
    item.roleSummarySections?.length || item.roleSummary?.trim()
  );
  const description = item.description?.trim();
  const inProgress =
    status === "applied" || status === "in_progress" || status === "offer";
  const sectionLabels: Record<SectionId, string> = {
    progress: t("career.dots.detail.section.progress", "진행"),
    why: t("career.dots.detail.section.why_short", "추천 이유"),
    role: t("career.dots.detail.section.role", "역할"),
    company: t("career.dots.detail.section.company", "회사"),
  };
  const postingBody = description ? (
    <RichText
      className="career-dots-detail-prose"
      variant="career"
      typography="body"
      content={description}
    />
  ) : null;
  const summaryAndDescription = (
    <>
      {hasSummary ? (
        <RoleSummaryBody
          className="career-dots-detail-summary"
          sections={item.roleSummarySections}
          text={item.roleSummary}
        />
      ) : null}
      {description ? (
        <div>
          {hasSummary ? (
            <h3 className="career-dots-detail-sub">
              {companyOpportunity
                ? t("career.dots.detail.company.about", "회사 소개")
                : t("career.dots.detail.role.posting_body", "공고 내용")}
            </h3>
          ) : null}
          {/* Deciding on it (from 추천), the whole posting is there to read; kept already, it opens on 더보기. */}
          {kept ? (
            <DetailExpandable>{postingBody}</DetailExpandable>
          ) : (
            postingBody
          )}
        </div>
      ) : null}
    </>
  );

  return (
    <motion.section
      ref={rootRef}
      tabIndex={-1}
      aria-label={companyOpportunity ? companyName : item.title}
      data-career-wide-page=""
      className={
        className ? `career-dots-detail ${className}` : "career-dots-detail"
      }
      variants={PAGE_ENTER}
      initial={reducedMotion ? false : "initial"}
      animate="animate"
    >
      {back}
      <CareerPanelIdentity
        shown={stuck}
        logo={<DotsLogo url={logoUrl} size="bar" />}
        title={companyOpportunity ? companyName : item.title}
        by={companyOpportunity ? null : companyName}
      />

      <motion.header variants={dotsRise} className="career-dots-detail-head">
        <span className="career-dots-detail-logo">
          <CompanyLogo
            logoUrl={logoUrl}
            name={companyName}
            size="lg"
          />
        </span>
        <div className="career-dots-detail-headline">
          <p className="career-dots-detail-company">
            {companyOpportunity ? null : openCompany ? (
              <BareButton
                type="button"
                className="career-dots-detail-company-link"
                onClick={openCompany}
              >
                {companyName}
              </BareButton>
            ) : (
              <span>{companyName}</span>
            )}
            {typeLabel ? (
              <span
                className="career-dots-detail-type"
                data-internal={internal || undefined}
              >
                {typeLabel}
              </span>
            ) : null}
          </p>
          <h1 className="career-dots-detail-title">
            {!companyOpportunity ? (
              item.title
            ) : openCompany ? (
              <BareButton
                type="button"
                className="career-dots-detail-company-link"
                onClick={openCompany}
              >
                {companyName}
              </BareButton>
            ) : (
              companyName
            )}
          </h1>
          {companyOpportunity && companyDescription ? (
            <p className="career-dots-detail-lede">{companyDescription}</p>
          ) : null}
          {facts.length || deadline ? (
            <ul className="career-dots-detail-facts">
              {facts.map((fact, index) => (
                <li key={`${index}:${fact}`}>{fact}</li>
              ))}
              {deadline ? (
                <li
                  data-tone={
                    deadline.tone === "plain" ? undefined : deadline.tone
                  }
                >
                  {deadline.label}
                </li>
              ) : null}
            </ul>
          ) : null}
          {showStatus ? (
            <motion.p
              key={`${status}:${state.appliedBy ?? ""}`}
              className="career-dots-detail-status"
              data-tone={STATUS_TONE[status]}
              initial={reducedMotion ? false : { opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={dotsPop}
            >
              <span className="career-dots-detail-status-dot" aria-hidden />
              {getDetailStatusLabel(status, t)}
              {state.appliedBy ? (
                <span className="career-dots-detail-status-by">
                  {state.appliedBy === "harper"
                    ? t(
                        "career.dots.progress.harper_submitted",
                        "Harper가 제출"
                      )
                    : t("career.dots.detail.status.by_self", "직접 표시")}
                </span>
              ) : null}
            </motion.p>
          ) : null}
        </div>
        {/* On a phone the answers fill the bar's width, so the menu takes the head's top right corner instead of a
            row of its own under them. */}
        {menu ? <span className="career-dots-detail-head-more">{menu}</span> : null}
      </motion.header>

      <div
        ref={stickyRef}
        className="career-dots-detail-sticky"
        data-stuck={stuck ? "" : undefined}
      >
        {hasBar ? (
          <div className="career-dots-detail-bar">
            {lead ?? live}
            {secondary}
            {askButton}
            {passButton}
            {menu}
          </div>
        ) : null}
        {error ? (
          <p className="career-dots-detail-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {/* The person's own words come first: what they noted is what they come back for. */}
      {showMemo && onUpdateTalentMemo ? (
        <DetailSection id="memo" title={memoLabel}>
          <TalentRoleMemo
            item={item}
            onAddTalentMemo={onUpdateTalentMemo}
            pending={pending}
          />
        </DetailSection>
      ) : null}

      <DetailSection id="progress" title={sectionLabels.progress}>
        {application ? (
          <CareerDotsApplicationSteps application={application} now={now} />
        ) : null}
        {tracked ? (
          <>
            <OpportunityReviews roleId={item.roleId} />
            <OpportunityPendingTasks roleId={item.roleId} />
            <ApplicationPreparationSteps
              item={item}
              onOpenChat={openChat}
              onOpenLink={onOpenLink}
            />
            <UpcomingAppointments
              roleId={item.roleId}
              position={
                inProgress
                  ? { title: item.title, companyName: item.companyName }
                  : undefined
              }
              fallbackMeeting={item.upcomingMeeting}
            />
            <OpportunitySharedMaterials item={item} onOpenChat={openChat} />
          </>
        ) : null}
        {tracked || timelineError ? (
          <TalentRoleActivityLog item={item} loadError={timelineError} />
        ) : null}
      </DetailSection>

      <DetailSection
        id="why"
        title={t("career.dots.detail.section.why", "Harper가 추천한 이유")}
      >
        {thought.length || reasons.length ? (
          <div className="career-dots-detail-why">
            {thought.map((text, index) => (
              <RichText
                key={index}
                className="career-dots-detail-prose"
                variant="career"
                typography="body"
                content={text}
              />
            ))}
            {reasons.length ? (
              <ul>
                {reasons.map((reason, index) => (
                  <li key={index}>
                    <RichText
                      className="career-dots-detail-prose"
                      variant="career"
                      typography="body"
                      content={reason}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {item.estimatedAnnualSalary ? (
          <div className="career-dots-detail-salary">
            <h3 className="career-dots-detail-sub">
              {t("career.history.estimated_salary.heading", "추정 연봉")}
            </h3>
            <p className="career-dots-detail-prose">
              {formatEstimatedAnnualSalary(item.estimatedAnnualSalary, locale)}
            </p>
            <p className="career-dots-detail-salary-note">
              {t(
                "career.history.estimated_salary.disclaimer",
                "Harper가 추정한 연봉으로, 정확하지 않을 수 있습니다."
              )}
            </p>
          </div>
        ) : null}
        {concerns.length ? (
          <div className="career-dots-detail-check">
            <h3 className="career-dots-detail-sub">
              {t("career.dots.opportunities.check", "확인할 점")}
            </h3>
            <ul>
              {concerns.map((concern, index) => (
                <li key={index}>
                  <RichText
                    className="career-dots-detail-prose"
                    variant="career"
                    typography="body"
                    content={concern}
                  />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {hasFit ? (
          <div>
            <h3 className="career-dots-detail-sub">
              {t("career.history.detail.preference_fit", "원하는 조건")}
            </h3>
            <OpportunityPreferenceFit
              items={item.preferenceFit}
              variant="plain"
            />
          </div>
        ) : null}
      </DetailSection>

      {/* The company comes before its posting: who they are, then what the role is. */}
      <DetailSection id="company" title={sectionLabels.company}>
        {companyOpportunity ? (
          summaryAndDescription
        ) : companyDescription ? (
          <p className="career-dots-detail-company-about">
            {companyDescription}
          </p>
        ) : null}
        <CompanyFactsGrid
          className="career-dots-detail-facts-grid"
          profile={profileQuery.data}
          basics={{
            employeeCountRange:
              company?.employeeCountRange ?? item.companyEmployeeCountRange,
            foundedYear: company?.foundedYear ?? item.companyFoundedYear,
            location: company?.location ?? item.companyHqLocation,
          }}
        />
        {companyOverview ? (
          <DetailExpandable>
            <RichText
              className="career-dots-detail-prose"
              variant="career"
              typography="body"
              referenceLinks
              content={companyOverview}
            />
          </DetailExpandable>
        ) : null}
        {contacts.length ? (
          <div>
            <h3 className="career-dots-detail-sub">
              {t("career.history.detail.contact_person", "연락할 사람")}
            </h3>
            <ul className="career-dots-detail-contacts">
              {contacts.map((contact) => (
                <li key={contact.name}>
                  <span>{contact.name}</span>
                  {contact.title ? <span>{contact.title}</span> : null}
                  {contact.emailChecked ? (
                    <span data-checked="">
                      {t(
                        "career.history.detail.contact_email_checked",
                        "확인된 이메일"
                      )}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {openCompany ? (
          <BareButton
            type="button"
            className="career-dots-detail-row-link"
            onClick={openCompany}
          >
            {/* No page of its own in Harper yet: the link leaves for the company's site. */}
            {item.companyDbId
              ? t("career.dots.detail.company.open_page", "회사 페이지 보기")
              : t("career.dots.detail.company.open_site", "회사 사이트 열기")}
            {item.companyDbId ? (
              <ArrowRight01 size={18} />
            ) : (
              <SquareArrowOutUpRight size={16} />
            )}
          </BareButton>
        ) : null}
        {companyOpportunity ? (
          // A company opportunity carries its company_workspace id as roleId.
          <CompanyJobsSection
            companyDbId={companyDbId}
            companyWorkspaceId={item.roleId}
          />
        ) : null}
      </DetailSection>

      <DetailSection id="role" title={sectionLabels.role}>
        {/* Above the posting: when it went up and its own page, so the original is one step away. */}
        {!companyOpportunity && (postedDate || postingUrl) ? (
          <p className="career-dots-detail-posting">
            {postedDate ? (
              <span>
                {t("career.history.detail.posted_on", "{date} 게시", {
                  values: { date: postedDate },
                })}
              </span>
            ) : null}
            {postingUrl ? (
              <BareButton
                type="button"
                className="career-dots-detail-link"
                onClick={() => onOpenLink(postingUrl)}
              >
                {getDotsSourceLinkLabel(item, t)}
                <SquareArrowOutUpRight size={14} />
              </BareButton>
            ) : null}
          </p>
        ) : null}
        {companyOpportunity ? null : summaryAndDescription}
        {companyOpportunity ? null : <OpportunityAgentMessages item={item} />}
      </DetailSection>

      {!internal && onOpenSimilar ? (
        <SimilarOpportunities item={item} onOpen={onOpenSimilar} />
      ) : null}

    </motion.section>
  );
}
