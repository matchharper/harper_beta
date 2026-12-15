import OpportunityStatusDropdown from "./OpportunityStatusDropdown";
import ApplicationPreparationSteps from "./ApplicationPreparationSteps";
import OpportunityDevelopmentMetrics from "./OpportunityDevelopmentMetrics";
import { formatEstimatedAnnualSalary } from "@/lib/career/estimatedSalary";
import React, { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CareerOpportunityType,
  type CareerCallStartRequest,
  type CareerHistoryOpportunity,
} from "../types";
import {
  getMetaItems,
  getOpportunityPanelTone,
  getOpportunityStatusLabel,
  getOpportunityTypeLabel,
} from "../CareerHistoryPanel";
import { getCareerCompanySectionTitle } from "../opportunityTypeMeta";
import RichText from "@/components/ui/rich-text";
import RoleSummaryBody from "./RoleSummaryBody";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Dot,
  FileText,
  HeartHandshake,
  MapPin,
} from "lucide-react";
import { InlinePanel } from "@/components/ui/panel";
import { cn } from "@/lib/utils";
import { OpportunityType } from "@/lib/opportunityType";
import { Badge } from "@/components/ui/badge";
import { getOpportunityPostingStatus } from "./opportunityPostingStatus";
import OpportunityPreferenceFit from "./OpportunityPreferenceFit";
import { BareButton, MuteButton } from "@/components/ui/button";
import { useMessages } from "@/i18n/useMessage";
import { useCareerT } from "@/i18n/useCareerT";
import type { CareerInternalOpportunityDecisionAction } from "@/lib/career/internalOpportunityDecision";
import { formatCareerLocation } from "@/lib/career/locationDisplay";
import {
  canChangeCareerOpportunityManagementStatus,
  type CareerOpportunityManagementStatus,
} from "./savedOpportunityStatus";
import UpcomingAppointments from "../UpcomingAppointments";
import TalentRoleActivityTimeline from "./TalentRoleActivityTimeline";
import NewOpportunityCompanyRoleSwitcher from "./NewOpportunityCompanyRoleSwitcher";
import HistoryOpportunityRoleActions from "./HistoryOpportunityRoleActions";
import OpportunityCard, { OpportunityRoleInformation } from "./OpportunityCard";
import OpportunityPostingSummary from "./OpportunityPostingSummary";
import OpportunityCompanySummary from "./OpportunityCompanySummary";
import OpportunityPendingTasks from "./OpportunityPendingTasks";
import { OpportunityReviews } from "./OpportunityReviews";
import SimilarOpportunities, {
  useSimilarOpportunities,
} from "./SimilarOpportunities";
import OpportunityDetailTabs from "./OpportunityDetailTabs";
import OpportunitySharedMaterials from "./OpportunitySharedMaterials";
import OpportunityAgentMessages from "./OpportunityAgentMessages";
import HistoryOpportunityDetailActions from "./HistoryOpportunityDetailActions";
import OpportunityCompanyTab from "./OpportunityCompanyTab";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import CareerDotsOpportunityDetail from "../dots/opportunities/detail/CareerDotsOpportunityDetail";

const EMPTY_COMPANY_OPPORTUNITIES: readonly CareerHistoryOpportunity[] = [];

export const OpportunityHeader = ({
  hideCompanyIdentity = false,
  item,
  layout = "responsive",
  onOpenCompanyInfo,
  onOpenOpportunityInfo,
  size = "default",
  extraComponent,
  hideTags = false,
}: {
  hideCompanyIdentity?: boolean;
  item: CareerHistoryOpportunity;
  layout?: "responsive" | "stacked";
  onOpenCompanyInfo?: (item: CareerHistoryOpportunity) => void;
  onOpenOpportunityInfo: (type: CareerOpportunityType) => void;
  size?: "default" | "sm";
  extraComponent?: ReactNode;
  hideTags?: boolean;
}) => {
  const t = useCareerT();
  const { locale } = useMessages();
  const postingStatus = getOpportunityPostingStatus(item, locale, t);
  const companyInfoLink = item.companyHomepageUrl ?? item.companyLinkedinUrl;
  const canOpenCompanyInfo = Boolean(
    onOpenCompanyInfo || item.companyDbId || companyInfoLink
  );
  const metaItems: { label: string; value: string | null }[] = getMetaItems(
    item,
    t
  ).map((meta) => ({
    label: meta,
    value: meta,
  }));
  const detailMetaItems = [
    {
      label: "location",
      value: formatCareerLocation(item.location, locale),
    },
    ...metaItems,
    ...(process.env.NODE_ENV === "development" &&
    size === "sm" &&
    item.estimatedAnnualSalary
      ? [
          {
            label: "estimatedSalary",
            value: t(
              "career.history.estimated_salary.range",
              "{range} (추정)",
              {
                values: {
                  range: formatEstimatedAnnualSalary(
                    item.estimatedAnnualSalary,
                    locale
                  ),
                },
              }
            ),
          },
        ]
      : []),
  ].filter(
    (meta): meta is { label: string; value: string } =>
      typeof meta.value === "string" && meta.value.trim().length > 0
  );
  const stacked = layout === "stacked";
  const compact = size === "sm";

  return (
    <div className="w-full">
      {!hideTags && (
        <div className="mb-4 flex w-fit flex-wrap items-center gap-2">
          <HistoryOpportunityInfoTag
            item={item}
            onOpenInfo={onOpenOpportunityInfo}
          />
          <HistoryOpportunityStatusTag item={item} />
        </div>
      )}

      <div
        className={cn(
          "flex w-full flex-col gap-3 relative",
          !stacked && "sm:flex-row sm:items-start sm:justify-between"
        )}
      >
        <div className="flex min-w-0 w-full flex-row items-start gap-3 sm:gap-4">
          {!hideCompanyIdentity &&
            (item.companyLogoUrl ? (
              <div className="shrink-0 flex p-1 items-center justify-center rounded-lg border border-neutral-1000-a05 bg-bg-default">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.companyLogoUrl}
                  alt={item.companyName}
                  className={cn(
                    "object-cover",
                    compact ? "h-8 w-8 rounded-md" : "h-10 w-10 rounded-lg"
                  )}
                />
              </div>
            ) : (
              <div
                className={cn(
                  "flex items-center justify-center bg-surface-inverse text-neutral-00",
                  compact ? "h-8 w-8 rounded-md" : "h-10 w-10 rounded-lg"
                )}
              >
                <Building2 className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
              </div>
            ))}

          <div className="flex min-w-0 flex-col items-start w-full">
            <div
              className={cn(
                "wrap-break-word font-medium leading-tight",
                compact ? "text-[14px] sm:text-base" : "text-[16px] sm:text-lg"
              )}
            >
              {item.title}
            </div>
            {!hideCompanyIdentity || postingStatus ? (
              <div className="mt-2 flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                {!hideCompanyIdentity ? (
                  <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
                    {canOpenCompanyInfo ? (
                      <BareButton
                        type="button"
                        onClick={() => {
                          if (onOpenCompanyInfo) {
                            onOpenCompanyInfo(item);
                            return;
                          }
                          if (companyInfoLink) {
                            window.open(
                              companyInfoLink,
                              "_blank",
                              "noopener,noreferrer"
                            );
                          }
                        }}
                        className="min-w-0 wrap-break-word text-left decoration-dotted underline underline-offset-2 text-neutral-primary font-medium text-[14px] transition-colors duration-200 hover:text-primary"
                      >
                        {item.companyName}
                      </BareButton>
                    ) : (
                      <span className="min-w-0 wrap-break-word">
                        {item.companyName}
                      </span>
                    )}
                  </div>
                ) : null}
                {postingStatus ? (
                  <div
                    className={cn(
                      "text-xs",
                      postingStatus.isExpired
                        ? "font-medium text-info"
                        : "text-neutral-muted"
                    )}
                  >
                    {postingStatus.label}
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-row items-center justify-between w-full mt-2 text-sm font-normal">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {detailMetaItems.map((meta, index) => (
                  <span
                    key={`${item.id}-detail-meta-${index}`}
                    className="inline-flex min-w-0 items-center gap-x-1 text-[13px] text-neutral-primary sm:text-[14px]"
                  >
                    {meta.label === "location" ? (
                      <MapPin className="h-3 w-3" />
                    ) : (
                      <span className="shrink-0 mr-1">·</span>
                    )}
                    <span className="min-w-0 wrap-break-word">
                      {meta.value}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {extraComponent && (
          <div className="absolute right-[-8px] top-[-8px]">
            {extraComponent}
          </div>
        )}
      </div>
    </div>
  );
};

export const HistoryOpportunityOverview = ({
  className,
  hideCompanyIdentity = false,
  item,
  onOpenCompanyInfo,
  onOpenLink,
  onOpenOpportunityInfo,
  hideTags = false,
  showMemoCard = true,
}: {
  className?: string;
  hideCompanyIdentity?: boolean;
  item: CareerHistoryOpportunity;
  onOpenCompanyInfo?: (item: CareerHistoryOpportunity) => void;
  onOpenLink: (url: string) => void;
  onOpenOpportunityInfo: (type: CareerOpportunityType) => void;
  hideTags?: boolean;
  showMemoCard?: boolean;
}) => {
  const t = useCareerT();
  const roleLink = item.href;
  const recommendationSummary = item.recommendationSummary?.trim() ?? "";
  const roleSummary = item.roleSummary?.trim();
  const recommendationConcerns = item.recommendationConcerns ?? [];
  const hasRecommendationContent =
    Boolean(item.recommendationNote || recommendationSummary) ||
    item.recommendationReasons.length > 0;
  const hasStandaloneJdButton = Boolean(roleLink) && !hasRecommendationContent;

  return (
    <div className={cn("flex w-full flex-col items-start", className)}>
      <OpportunityHeader
        hideCompanyIdentity={hideCompanyIdentity}
        item={item}
        onOpenCompanyInfo={onOpenCompanyInfo}
        onOpenOpportunityInfo={onOpenOpportunityInfo}
        hideTags={hideTags}
      />

      {roleSummary ? (
        <section className="mt-6 w-full space-y-2">
          <h2 className="text-sm text-neutral-muted">
            {t("career.profile.documents.call_note_key_points", "요약")}
          </h2>
          <RoleSummaryBody sections={item.roleSummarySections} text={roleSummary} />
        </section>
      ) : null}
      {hasRecommendationContent && (
        <div
          className={cn(
            "mt-6 flex w-full flex-col gap-3 text-[13px] leading-6 text-neutral-primary sm:text-sm",
            showMemoCard && "career-glass p-3 sm:p-4"
          )}
        >
          <div className="flex w-full flex-row items-center justify-between gap-3 text-neutral-muted">
            <div className="min-w-0">
              {t("career.history.harper_memo", "Harper 메모")}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {roleLink && (
                <BareButton
                  type="button"
                  onClick={() => onOpenLink(roleLink)}
                  className="flex cursor-pointer flex-row items-center gap-1 underline underline-offset-4 transition-colors duration-200 hover:text-primary"
                >
                  <ArrowUpRight className="h-4 w-4" />
                  {t("career.common.career.0wohsg4", "원문 보기")}
                </BareButton>
              )}
              <OpportunityAgentMessages item={item} />
            </div>
          </div>
          <div className="mt-1 h-[1px] w-full bg-neutral-1000-a05" />
          <div className="flex flex-col gap-1.5 py-2">
            {item.recommendationNote ? (
              <p className="mb-2 leading-6">{item.recommendationNote}</p>
            ) : null}
            {recommendationSummary && (
              <div className="mb-2">{recommendationSummary}</div>
            )}
            {item.recommendationReasons.map((reason, index) => (
              <div
                key={`${item.id}-${index}`}
                className="flex w-full flex-row items-start justify-start gap-1"
              >
                <Dot className="mt-0.5 h-5 w-5 min-w-5" />
                <div
                  className="min-w-0 text-sm"
                  dangerouslySetInnerHTML={{ __html: reason }}
                />
              </div>
            ))}
            {recommendationConcerns.map((concern, index) => (
              <div
                key={`${item.id}-concern-${index}`}
                className="flex w-full flex-row items-start justify-start gap-1"
              >
                <Dot className="mt-0.5 h-5 w-5 min-w-5" />
                <div className="min-w-0">
                  {t("career.common.career.0z5xpdx", "지원전 검토 사항")}
                  {": "}
                  {concern}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!hasRecommendationContent && (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {hasStandaloneJdButton && (
            <BareButton
              type="button"
              onClick={() => {
                if (roleLink) onOpenLink(roleLink);
              }}
              className="bg-bg-weak hover:bg-interaction-hover inline-flex min-h-10 items-center justify-center gap-2 rounded-control px-4 text-[13px] font-normal"
            >
              {t("career.common.career.0wohsg4", "원문 보기")}
              <ArrowUpRight className="h-4 w-4" />
            </BareButton>
          )}
          <OpportunityAgentMessages item={item} />
        </div>
      )}

      {process.env.NODE_ENV === "development" ? (
        <OpportunityDevelopmentMetrics item={item} className="mt-4" />
      ) : null}
      <OpportunityPreferenceFit
        className="mt-4"
        items={item.preferenceFit}
        variant="detail"
      />
    </div>
  );
};

const HistorySectionTitle = ({
  icon,
  title,
  openText,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  openText?: string;
  onClick?: () => void;
}) => (
  <div className="flex w-full flex-row items-center justify-between">
    <div className="flex items-center gap-2 text-[14px] font-medium leading-5 text-neutral-primary">
      {icon}
      <span>{title}</span>
    </div>
    {openText && onClick && (
      <BareButton
        type="button"
        onClick={onClick}
        className="flex flex-row items-center gap-1 text-sm text-neutral-muted underline underline-offset-4 transition-colors duration-200 hover:text-primary"
      >
        <ArrowUpRight className="h-3.5 w-3.5" />
        {openText}
      </BareButton>
    )}
  </div>
);

const HistoryDetailArrowButton = ({
  direction,
  onClick,
}: {
  direction: "prev" | "next";
  onClick: () => void;
}) => {
  const t = useCareerT();

  return (
    <BareButton
      type="button"
      aria-label={direction === "prev" ? "이전 기회" : "다음 기회"}
      onClick={onClick}
      className={cn(
        "absolute top-1/2 z-10 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-neutral-1000-a10 bg-bg-floating text-neutral-muted transition-colors hover:border-neutral-400 hover:bg-bg-weak hover:text-neutral-primary",
        direction === "prev" ? "left-4" : "right-4"
      )}
    >
      {direction === "prev" && <ArrowLeft className="h-4 w-4" />}
      {direction === "next" && <ArrowRight className="h-4 w-4" />}
    </BareButton>
  );
};

export const HistoryOpportunityAdditionalDetails = ({
  className,
  includeSource = false,
  item,
  onOpenCompanyInfo,
  onOpenLink,
}: {
  className?: string;
  includeSource?: boolean;
  item: CareerHistoryOpportunity;
  onOpenCompanyInfo?: (item: CareerHistoryOpportunity) => void;
  onOpenLink: (url: string) => void;
}) => {
  const t = useCareerT();
  const companyInfoLink = item.companyHomepageUrl ?? item.companyLinkedinUrl;
  const canOpenCompanyInfo = Boolean(item.companyDbId || companyInfoLink);
  const sourceLink = item.externalJdUrl ?? item.href;

  return (
    <div
      className={cn(
        "flex flex-col gap-8 text-[14px] font-normal text-neutral-primary sm:text-[15px]",
        className
      )}
    >
      <div className="space-y-2">
        <HistorySectionTitle
          icon={<Building2 className="h-4 w-4" />}
          title={
            includeSource
              ? t(
                  "career.history.opportunity_detail_content.company_source",
                  "회사 / 출처"
                )
              : getCareerCompanySectionTitle(item.opportunityType, t)
          }
          openText={
            canOpenCompanyInfo
              ? item.companyDbId
                ? t("career.common.career.0ol21b2", "회사 정보")
                : t("career.common.career.09c4j2c", "링크 열기")
              : undefined
          }
          onClick={
            canOpenCompanyInfo
              ? () => {
                  if (onOpenCompanyInfo) {
                    onOpenCompanyInfo(item);
                    return;
                  }
                  if (companyInfoLink) onOpenLink(companyInfoLink);
                }
              : undefined
          }
        />
        <div className="h-px w-full bg-neutral-1000-a05" />
        <div className="text-sm leading-6">
          <OpportunityCompanySummary item={item} fallbackClassName="" />
        </div>
      </div>

      <div className="space-y-2">
        <HistorySectionTitle
          icon={<FileText className="h-4 w-4" />}
          title={t("career.common.career.0f24yir", "하는 일")}
        />
        <div className="h-px w-full bg-neutral-1000-a05" />
        {item.description?.trim() ? (
          <RichText variant="career" content={item.description} />
        ) : (
          <div className="text-sm leading-6">
            {t(
              "career.common.career.1ugn5p7",
              "아직 상세 역할 설명이 정리되지 않았습니다."
            )}
          </div>
        )}
      </div>
    </div>
  );
};

type HistoryOpportunityInlinePageProps = {
  /** Opens one of the similar opportunities shown with the posting. */
  onOpenSimilar?: (item: CareerHistoryOpportunity) => void;
  /** Replaces the status actions for an opportunity the talent has not answered yet. */
  decisionActions?: ReactNode;
  className?: string;
  item: CareerHistoryOpportunity;
  onBack: () => void;
  backLabel?: string;
  timelineError?: ReactNode;
  onOpenCompanyInfo?: (item: CareerHistoryOpportunity) => void;
  onOpenChat?: () => void;
  onOpenLink: (url: string) => void;
  onApply: () => void;
  onInternalDecisionAction?: (
    action: CareerInternalOpportunityDecisionAction
  ) => void;
  onSavedStatusChange?: (value: CareerOpportunityManagementStatus) => void;
  onStartMockInterview?: (
    request: CareerCallStartRequest
  ) => boolean | Promise<boolean>;
  onUpdateTalentMemo?: (
    item: CareerHistoryOpportunity,
    talentMemo: string | null
  ) => void | Promise<void>;
  pending: boolean;
  onKeepDecision?: (action: "accept" | "decline") => void;
  roleActionsOnDesktop?: boolean;
  savedStatus?: CareerOpportunityManagementStatus;
};

/**
 * An opportunity the person kept, answered or passed, as its own page. Theme B draws it with the one design every
 * state of an opportunity shares (CareerDotsOpportunityDetail); theme A keeps the tabbed page below.
 */
export const HistoryOpportunityInlinePage = (
  props: HistoryOpportunityInlinePageProps
) => {
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  if (!dots) return <ClassicHistoryOpportunityInlinePage {...props} />;
  const backLabel =
    props.backLabel ?? t("career.history.back_to_list", "전체 목록");
  return (
    <CareerDotsOpportunityDetail
      key={props.item.id}
      className={props.className}
      item={props.item}
      back={
        <CareerPageBack toParent label={backLabel} onBack={props.onBack}>
          <div className="mb-2 flex items-center">
            <MuteButton variant="transparent" onClick={props.onBack}>
              <ArrowLeft aria-hidden className="size-4" />
              {backLabel}
            </MuteButton>
          </div>
        </CareerPageBack>
      }
      pending={props.pending}
      legacyActions={props.decisionActions}
      savedStatus={props.savedStatus}
      timelineError={props.timelineError}
      onApply={props.onApply}
      onInternalDecisionAction={props.onInternalDecisionAction}
      onKeepDecision={props.onKeepDecision}
      onOpenChat={props.onOpenChat}
      onOpenCompany={props.onOpenCompanyInfo}
      onOpenLink={props.onOpenLink}
      onOpenSimilar={props.onOpenSimilar}
      onSavedStatusChange={props.onSavedStatusChange}
      onStartMockInterview={props.onStartMockInterview}
      onUpdateTalentMemo={props.onUpdateTalentMemo}
    />
  );
};

const ClassicHistoryOpportunityInlinePage = ({
  className,
  item,
  onBack,
  backLabel,
  timelineError,
  onOpenCompanyInfo,
  onOpenChat,
  onOpenLink,
  onOpenSimilar,
  onApply,
  onInternalDecisionAction,
  onSavedStatusChange,
  onUpdateTalentMemo,
  onStartMockInterview,
  pending,
  onKeepDecision,
  decisionActions,
  roleActionsOnDesktop = true,
  savedStatus,
}: HistoryOpportunityInlinePageProps) => {
  const t = useCareerT();
  const pageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      pageRef.current?.focus({ preventScroll: true });
      pageRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [item.id]);
  const canChangeStatus = canChangeCareerOpportunityManagementStatus(item);
  const inProgress =
    savedStatus === "applied" ||
    savedStatus === "connected" ||
    savedStatus === "offer";
  const [archiveExpanded, setArchiveExpanded] = useState(true);
  const archived = savedStatus === "archived";
  const external = !(item.isInternal || item.sourceType === "internal");
  // The list sits in the 기회 정보 tab; loading starts when the detail opens.
  useSimilarOpportunities(item, external && Boolean(onOpenSimilar));
  // Every detail shows its buttons in one place, right under the card.
  const actions = decisionActions ?? (
    <HistoryOpportunityDetailActions
      item={item}
      pending={pending}
      onApply={onApply}
      onSavedStatusChange={onSavedStatusChange}
      onKeepDecision={onKeepDecision}
      onInternalDecisionAction={onInternalDecisionAction}
    />
  );
  return (
    <section
      data-opportunity-detail={archived ? undefined : true}
      ref={pageRef}
      tabIndex={-1}
      aria-label={item.title}
      className={cn(
        "min-w-0 pb-24 text-neutral-primary outline-none md:pb-8",
        className
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <CareerPageBack
          label={backLabel ?? t("career.history.back_to_list", "전체 목록")}
          onBack={onBack}
        >
          <MuteButton variant="transparent" onClick={onBack}>
            <ArrowLeft aria-hidden className="size-4" />
            {backLabel ?? t("career.history.back_to_list", "전체 목록")}
          </MuteButton>
        </CareerPageBack>
        {savedStatus ? (
          <OpportunityStatusDropdown
            includeArchive={!archived && external}
            prominent={archived}
            disabled={pending}
            status={savedStatus}
            onChange={canChangeStatus ? onSavedStatusChange : undefined}
          />
        ) : null}
      </div>

      <header className="mb-2">
        <h1 className="sr-only">{item.title}</h1>
        <OpportunityCard
          item={item}
          expanded={archived && archiveExpanded}
          onToggle={
            archived ? () => setArchiveExpanded(!archiveExpanded) : undefined
          }
          onOpenCompanyInfo={onOpenCompanyInfo}
          onOpenLink={(_, url) => onOpenLink(url)}
          headerFooter={
            !archived && !inProgress ? (
              <OpportunityPostingSummary item={item} />
            ) : undefined
          }
          showUnreadIndicator={false}
        />
        <div className="pt-3 empty:hidden">{actions}</div>
      </header>
      {archived ? (
        <>
          <OpportunityReviews roleId={item.roleId} />
          <ApplicationPreparationSteps
            item={item}
            onOpenChat={onOpenChat}
            onOpenLink={onOpenLink}
          />
          <TalentRoleActivityTimeline
            item={item}
            pending={pending}
            loadError={timelineError}
            onAddTalentMemo={onUpdateTalentMemo}
          />
          <HistoryOpportunityRoleActions
            item={item}
            className={cn("mt-10", !roleActionsOnDesktop && "md:hidden")}
            onOpenChat={onOpenChat}
            onStartMockInterview={onStartMockInterview}
          />
        </>
      ) : (
        <OpportunityDetailTabs
          key={item.id}
          activity={
            <div className="space-y-6">
              <OpportunityReviews roleId={item.roleId} />
              <OpportunityPendingTasks roleId={item.roleId} />
              <OpportunitySharedMaterials item={item} onOpenChat={onOpenChat} />
              <ApplicationPreparationSteps
                item={item}
                onOpenChat={onOpenChat}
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
              <TalentRoleActivityTimeline
                showMemo
                item={item}
                pending={pending}
                loadError={timelineError}
                onAddTalentMemo={onUpdateTalentMemo}
              />
              {!inProgress && (
                <HistoryOpportunityRoleActions
                  className={cn(!roleActionsOnDesktop && "md:hidden")}
                  item={item}
                  onOpenChat={onOpenChat}
                  onStartMockInterview={onStartMockInterview}
                />
              )}
            </div>
          }
          opportunity={
            <div className="space-y-5">
              <OpportunityRoleInformation
                item={item}
                factsSection="role"
                fullDescription
                onOpenLink={onOpenLink}
              />
              {external && onOpenSimilar ? (
                <SimilarOpportunities item={item} onOpen={onOpenSimilar} />
              ) : null}
            </div>
          }
          company={
            <OpportunityCompanyTab
              item={item}
              onOpenCompanyInfo={onOpenCompanyInfo}
              onOpenLink={onOpenLink}
            />
          }
        />
      )}
    </section>
  );
};

const HistoryOpportunityDetailContent = ({
  item,
  companyOpportunities = EMPTY_COMPANY_OPPORTUNITIES,
  canMoveNext = false,
  canMovePrev = false,
  onOpenCompanyInfo,
  onOpenChat,
  onOpenLink,
  onOpenOpportunityInfo,
  onMoveNext,
  onMovePrev,
  onSelectCompanyOpportunity,
  onStartMockInterview,
  roleActionsOnDesktop = true,
  showRoleActions = true,
}: {
  item: CareerHistoryOpportunity;
  companyOpportunities?: readonly CareerHistoryOpportunity[];
  canMoveNext?: boolean;
  canMovePrev?: boolean;
  onOpenCompanyInfo?: (item: CareerHistoryOpportunity) => void;
  onOpenChat?: () => void;
  onOpenLink: (url: string) => void;
  onOpenOpportunityInfo: (type: CareerOpportunityType) => void;
  onMoveNext?: () => void;
  onMovePrev?: () => void;
  onSelectCompanyOpportunity?: (item: CareerHistoryOpportunity) => void;
  onStartMockInterview?: (
    request: CareerCallStartRequest
  ) => boolean | Promise<boolean>;
  roleActionsOnDesktop?: boolean;
  showRoleActions?: boolean;
}) => {
  const hasCompanyRoleGroup =
    Boolean(onSelectCompanyOpportunity) && companyOpportunities.length > 1;

  return (
    <div>
      <div className="relative">
        {canMovePrev && onMovePrev && (
          <HistoryDetailArrowButton direction="prev" onClick={onMovePrev} />
        )}
        {canMoveNext && onMoveNext && (
          <HistoryDetailArrowButton direction="next" onClick={onMoveNext} />
        )}
        <InlinePanel
          className={cn("rounded-2xl p-1", getOpportunityPanelTone(item))}
        >
          <div className="career-glass overflow-hidden">
            {/* EXPERIMENT(new-opportunity-company-role-switcher): this is the
                company-level navigation layer. Remove this block and its
                optional props to restore the previous detail UI. */}
            {hasCompanyRoleGroup && onSelectCompanyOpportunity ? (
              <NewOpportunityCompanyRoleSwitcher
                key={companyOpportunities[0]?.companyDbId ?? item.id}
                activeOpportunityId={item.id}
                onOpenCompanyInfo={onOpenCompanyInfo}
                opportunities={companyOpportunities}
                onSelect={onSelectCompanyOpportunity}
              />
            ) : null}

            <div
              className={cn(
                "flex w-full flex-col items-start justify-between px-5 py-4",
                hasCompanyRoleGroup && "border-t border-neutral-1000-a05"
              )}
            >
              <HistoryOpportunityOverview
                hideCompanyIdentity={hasCompanyRoleGroup}
                item={item}
                onOpenCompanyInfo={onOpenCompanyInfo}
                onOpenLink={onOpenLink}
                onOpenOpportunityInfo={onOpenOpportunityInfo}
              />
            </div>

            <HistoryOpportunityAdditionalDetails
              item={item}
              onOpenCompanyInfo={onOpenCompanyInfo}
              onOpenLink={onOpenLink}
              className="px-5 pb-2"
            />
          </div>
        </InlinePanel>
      </div>

      {showRoleActions ? (
        <HistoryOpportunityRoleActions
          key={item.id}
          className={cn("mx-3 mt-5", !roleActionsOnDesktop && "md:hidden")}
          item={item}
          onOpenChat={onOpenChat}
          onStartMockInterview={onStartMockInterview}
        />
      ) : null}
    </div>
  );
};

export default React.memo(HistoryOpportunityDetailContent);

export const HistoryOpportunityInfoTag = ({
  item,
  onOpenInfo,
}: {
  item: CareerHistoryOpportunity;
  onOpenInfo: (type: CareerOpportunityType) => void;
}) => {
  const t = useCareerT();
  const label = getOpportunityTypeLabel(item, t);
  const noInfo = item.isUserAdded || Boolean(item.hiringPost);
  const isConnectionOpportunity =
    item.opportunityType === OpportunityType.InternalRecommendation ||
    item.opportunityType === OpportunityType.IntroRequest;
  const textColor = isConnectionOpportunity
    ? "bg-primary-faded text-primary"
    : "bg-bg-weak text-neutral-primary";

  return (
    <Badge
      onClick={noInfo ? undefined : () => onOpenInfo(item.opportunityType)}
      icon={
        isConnectionOpportunity ? (
          <HeartHandshake className="h-3.5 w-3.5 text-primary" />
        ) : undefined
      }
      className={cn(
        "flex shrink-0 flex-row items-center gap-2 text-xs transition-colors md:text-[13px]",
        !noInfo && "hover:opacity-90",
        textColor
      )}
    >
      {label}
    </Badge>
  );
};

export const HistoryOpportunityStatusTag = ({
  item,
}: {
  item: CareerHistoryOpportunity;
}) => {
  const t = useCareerT();
  const label = getOpportunityStatusLabel(item, t);

  if (!label) return null;

  return (
    <Badge className="flex shrink-0 flex-row items-center gap-2 bg-bg-weak text-xs text-neutral-muted md:text-[13px]">
      {label}
    </Badge>
  );
};
