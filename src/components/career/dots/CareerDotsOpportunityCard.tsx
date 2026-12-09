import { Bookmark, Building2, Loader2, MessageCircle, ThumbsDown } from "lucide-react";
import { memo } from "react";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatCareerLocation } from "@/lib/career/locationDisplay";
import { OpportunityType } from "@/lib/opportunityType";
import { formatRelativeTime } from "@/lib/utils";
import { formatEmploymentType, formatWorkMode } from "../CareerHistoryPanel";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import {
  getExternalOpportunityApplyLabel,
  getExternalOpportunityLabel,
  isCompanyOpportunity,
  isHiringPostOpportunity,
} from "../history/hiringPost";
import { useOpportunityAsk } from "../history/OpportunityAskActions";
import {
  getOpportunityDeadlineLabel,
  getOpportunityPostingStatus,
  isCareerHistoryOpportunityExpired,
} from "../history/opportunityPostingStatus";
import {
  getCareerNegativeActionLabel,
  getCareerOpportunityTypeLabel,
  getCareerPositiveActionIcon,
  getCareerPositiveActionLabel,
} from "../opportunityTypeMeta";
import type { CareerHistoryOpportunity } from "../types";
import { formatEmployeeCountRange } from "../watchlist/watchlistFormatters";

type OpportunityAction = (item: CareerHistoryOpportunity) => unknown;

export type CareerDotsOpportunityActions = {
  onApply: OpportunityAction;
  onKeep: OpportunityAction;
  onNegative: OpportunityAction;
  onOpenCompanyInfo?: OpportunityAction;
  onPositive: OpportunityAction;
  onToggleOpportunity: OpportunityAction;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** A deadline this close is drawn as a warning on the card. */
const DEADLINE_SOON_DAYS = 7;

/**
 * Theme B's recommendation card: enough to decide without opening it. Who and what, the facts that rule it in or
 * out (where, how, until when, and the conditions the posting sets, years of experience among them), why Harper
 * picked it and what to check, and the answers themselves on the card.
 */
export default memo(function CareerDotsOpportunityCard({
  item,
  pending,
  onApply,
  onKeep,
  onNegative,
  onOpenCompanyInfo,
  onPositive,
  onToggleOpportunity,
}: CareerDotsOpportunityActions & {
  item: CareerHistoryOpportunity;
  pending: boolean;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const navigation = useCareerWorkspaceNavigation();
  const { ask, canAsk } = useOpportunityAsk(item);
  const isInternal = item.isInternal || item.sourceType === "internal";
  const companyOpportunity = isCompanyOpportunity(item);

  // An open posting needs no label; companies, hiring posts and the ones that come through Harper say what they are.
  const typeLabel = isInternal
    ? item.opportunityType === OpportunityType.IntroRequest
      ? getCareerOpportunityTypeLabel(item.opportunityType, t)
      : t("career.history.new_opportunity_list.internal_connection_label", "Harper 연결")
    : companyOpportunity || isHiringPostOpportunity(item)
      ? getExternalOpportunityLabel(item, t)
      : null;
  const title = companyOpportunity ? item.companyDescription?.trim() : item.title;
  const canOpenCompany = Boolean(
    onOpenCompanyInfo &&
      (item.companyDbId || item.companyHomepageUrl || item.companyLinkedinUrl)
  );

  // The summary's sections after the company and the role: who can apply (years of experience and other hard
  // requirements), where and how, and pay, each only when the posting states it (externalRecommendationsV2 prompts).
  const conditions = item.roleSummarySections?.slice(2) ?? [];
  const expired = isCareerHistoryOpportunityExpired(item);
  const deadline = expired ? null : getOpportunityDeadlineLabel(item, locale, t);
  const deadlineSoon =
    Boolean(deadline) &&
    Boolean(item.expiresAt) &&
    Date.parse(item.expiresAt ?? "") - Date.now() <= DEADLINE_SOON_DAYS * DAY_MS;
  const posting = deadline ? null : getOpportunityPostingStatus(item, locale, t);
  const facts = [
    // With sections, where and how the work happens is one of them.
    ...(conditions.length
      ? []
      : [formatCareerLocation(item.location, locale), formatWorkMode(item.workMode, t)]),
    ...item.employmentTypes.map((value) => formatEmploymentType(value, t)),
    formatEmployeeCountRange(item.companyEmployeeCountRange, locale, t),
  ].filter((fact): fact is string => Boolean(fact));

  const why =
    (companyOpportunity ? null : item.recommendationSummary?.trim()) ||
    item.recommendationNote?.trim() ||
    (companyOpportunity ? item.recommendationSummary?.trim() : null) ||
    null;
  const reasons = why ? [] : item.recommendationReasons.filter((reason) => reason.trim());
  const concerns = (item.recommendationConcerns ?? []).filter((concern) => concern.trim());

  const positiveLabel = getCareerPositiveActionLabel(item.opportunityType, t);
  const negativeLabel = getCareerNegativeActionLabel(item.opportunityType, t);
  const PositiveIcon = getCareerPositiveActionIcon(item.opportunityType);
  const askLabel = t("career.history.job_actions.ask", "질문하기");
  const recommendedAgo = formatRelativeTime(item.recommendedAt, locale);

  return (
    <article
      className="career-dots-opp"
      data-opportunity-id={item.id}
      data-unread={item.viewedAt ? undefined : ""}
    >
      <header className="career-dots-opp-head">
        <span className="career-dots-opp-logo" aria-hidden>
          {item.companyLogoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="" loading="lazy" src={item.companyLogoUrl} />
          ) : (
            <Building2 />
          )}
        </span>
        <div className="career-dots-opp-heading">
          <p className="career-dots-opp-company">
            {canOpenCompany ? (
              <BareButton
                type="button"
                className="career-dots-opp-company-link"
                onClick={() => onOpenCompanyInfo?.(item)}
              >
                {item.companyName}
              </BareButton>
            ) : (
              <span>{item.companyName}</span>
            )}
            {typeLabel ? (
              <span className="career-dots-opp-type" data-internal={isInternal || undefined}>
                {typeLabel}
              </span>
            ) : null}
          </p>
          {/* The title opens the opportunity; its hit area covers the card (actions sit above it). */}
          <BareButton
            type="button"
            className="career-dots-opp-open"
            aria-label={companyOpportunity ? item.companyName : `${item.companyName} · ${item.title}`}
            onClick={() => onToggleOpportunity(item)}
          >
            {title ? <span className="career-dots-opp-title">{title}</span> : null}
          </BareButton>
        </div>
        {recommendedAgo ? (
          <span className="career-dots-opp-time">
            {item.viewedAt ? null : <span className="career-dots-opp-unread" aria-hidden />}
            {recommendedAgo}
          </span>
        ) : null}
      </header>

      {facts.length || deadline || posting ? (
        <ul className="career-dots-opp-facts">
          {deadline ? (
            <li data-tone={deadlineSoon ? "warning" : undefined}>{deadline}</li>
          ) : posting ? (
            <li data-tone={posting.isExpired ? "critical" : undefined}>{posting.label}</li>
          ) : null}
          {facts.map((fact, index) => (
            <li key={`${index}:${fact}`}>{fact}</li>
          ))}
        </ul>
      ) : null}

      {conditions.length ? (
        <dl className="career-dots-opp-conditions">
          {conditions.map((section, index) => (
            <div key={`${index}:${section.label}`}>
              <dt>{section.label}</dt>
              <dd>{section.content}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {why || reasons.length || concerns.length ? (
        <div className="career-dots-opp-why">
          <HarperFace state="idle" size={20} compact className="career-dots-opp-face" />
          <div className="career-dots-opp-why-body">
            {why ? <p>{why}</p> : null}
            {reasons.length ? (
              <ul>
                {reasons.map((reason, index) => (
                  <li key={index}>{reason}</li>
                ))}
              </ul>
            ) : null}
            {concerns.length ? (
              <div className="career-dots-opp-concerns">
                <span>{t("career.dots.opportunities.check", "확인할 점")}</span>
                <ul>
                  {concerns.map((concern, index) => (
                    <li key={index}>{concern}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="career-dots-opp-actions">
        {isInternal ? (
          <Tooltips text={t("career.history.keep.tooltip", "저장해두고 나중에 결정")}>
            <BareButton
              type="button"
              className="career-dots-button"
              disabled={pending}
              onClick={() => onKeep(item)}
            >
              <Bookmark aria-hidden />
              {t("career.dots.opportunities.keep", "저장")}
            </BareButton>
          </Tooltips>
        ) : (
          <BareButton
            type="button"
            className="career-dots-button"
            disabled={pending}
            onClick={() => onPositive(item)}
          >
            {PositiveIcon ? <PositiveIcon aria-hidden /> : null}
            {positiveLabel}
          </BareButton>
        )}
        <BareButton
          type="button"
          className="career-dots-button"
          disabled={pending}
          onClick={() => onNegative(item)}
        >
          <ThumbsDown aria-hidden />
          {negativeLabel}
        </BareButton>
        {canAsk ? (
          <BareButton
            type="button"
            className="career-dots-button"
            data-variant="ghost"
            onClick={() => {
              if (ask()) navigation?.openChat();
            }}
          >
            <MessageCircle aria-hidden />
            {askLabel}
          </BareButton>
        ) : null}
        <BareButton
          type="button"
          className="career-dots-button career-dots-opp-primary"
          data-variant="primary"
          disabled={pending || (!isInternal && expired)}
          onClick={() => (isInternal ? onPositive(item) : onApply(item))}
        >
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          {isInternal ? positiveLabel : getExternalOpportunityApplyLabel(item, t)}
        </BareButton>
      </div>
    </article>
  );
});
