import { Loader2 } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { Bookmark } from "@/components/animate-ui/icons/hugeicons/bookmark";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { MessageCircleMore } from "@/components/animate-ui/icons/hugeicons/message-circle-more";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { OpportunityType } from "@/lib/opportunityType";
import { formatRelativeTime } from "@/lib/utils";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import {
  getExternalOpportunityLabel,
  isCompanyOpportunity,
  isHiringPostOpportunity,
} from "../history/hiringPost";
import { useOpportunityAsk } from "../history/OpportunityAskActions";
import { isCareerHistoryOpportunityExpired } from "../history/opportunityPostingStatus";
import {
  getCareerNegativeActionLabel,
  getCareerOpportunityTypeLabel,
} from "../opportunityTypeMeta";
import type { CareerHistoryOpportunity } from "../types";
import { DotsLogo } from "./opportunities/DotsLogo";
import {
  canBlockDotsCompany,
  canMarkDotsApplied,
  canOpenDotsCompany,
  canShareDotsOpportunity,
  DotsAppliedMyselfItem,
  DotsBlockCompanyItem,
  DotsOpportunityMenu,
  DotsShareItem,
} from "./opportunities/DotsOpportunityMenu";
import {
  getDotsForwardLabel,
  getDotsOpportunityName,
} from "./opportunities/labels";
import {
  getOpportunityFacts,
  getOpportunityWhy,
} from "./opportunities/opportunityCardText";
import { getCardDeadline } from "./opportunities/opportunityFacts";

type OpportunityAction = (item: CareerHistoryOpportunity) => unknown;

export type CareerDotsOpportunityActions = {
  /** 이미 지원했어요: they applied outside Harper; it moves to 진행 상황 as 지원함. */
  onAppliedMyself?: OpportunityAction;
  onApply: OpportunityAction;
  /** 이 회사 추천 안 받기: the company goes on the excluded companies and this recommendation is passed. */
  onBlockCompany?: OpportunityAction;
  onKeep: OpportunityAction;
  onNegative: OpportunityAction;
  onOpenCompanyInfo?: OpportunityAction;
  /** Opens the original posting in a new tab. */
  onOpenLink?: (item: CareerHistoryOpportunity, url: string) => unknown;
  onPositive: OpportunityAction;
  onToggleOpportunity: OpportunityAction;
};

/**
 * One recommendation in theme B's 추천, drawn like an item of muse.ai's feed: no card around it, the company's logo
 * at the left and everything else in one column beside it. The title with when it came, one line of who and the
 * facts that rule it in or out, why Harper picked it as plain text, then the answers in a row: the one that moves
 * it forward (apply, reach out, or accept what came through Harper) and 저장 · 넘기기 beside it as icons named on hover, 질문 at the far right.
 * Behind ⋯: 이미 지원했어요, 이 회사 추천 안 받기 and 공유하기. The title opens the opportunity, the company's name the company.
 */
export default memo(function CareerDotsOpportunityCard({
  item,
  pending,
  onAppliedMyself,
  onApply,
  onBlockCompany,
  onKeep,
  onNegative,
  onOpenCompanyInfo,
  onOpenLink,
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
  // `pending` covers the whole card; remember which answer was pressed so only that one spins.
  const [pressed, setPressed] = useState<"save" | "pass" | null>(null);
  useEffect(() => {
    if (!pending) setPressed(null);
  }, [pending]);
  const isInternal = item.isInternal || item.sourceType === "internal";
  const companyOpportunity = isCompanyOpportunity(item);

  // An open posting needs no label; companies, hiring posts and the ones that come through Harper say what they are.
  const typeLabel = isInternal
    ? item.opportunityType === OpportunityType.IntroRequest
      ? getCareerOpportunityTypeLabel(item.opportunityType, t)
      : t(
          "career.history.new_opportunity_list.internal_connection_label",
          "Harper 연결"
        )
    : companyOpportunity || isHiringPostOpportunity(item)
      ? getExternalOpportunityLabel(item, t)
      : null;
  const canOpenCompany = Boolean(onOpenCompanyInfo) && canOpenDotsCompany(item);

  const deadline = getCardDeadline(item, locale, t);
  const facts = getOpportunityFacts(item, locale, t);
  const expired = isCareerHistoryOpportunityExpired(item);

  const why = getOpportunityWhy(item);
  const reasons = why
    ? []
    : item.recommendationReasons.filter((reason) => reason.trim());
  const concerns = (item.recommendationConcerns ?? []).filter((concern) =>
    concern.trim()
  );

  const name = getDotsOpportunityName(item);
  const recommendedAgo = formatRelativeTime(item.recommendedAt, locale);
  const description = companyOpportunity
    ? item.companyDescription?.trim()
    : null;
  const saveLabel = t("career.dots.opportunities.keep", "저장");
  const passLabel = isInternal
    ? getCareerNegativeActionLabel(item.opportunityType, t)
    : t("career.dots.opportunities.pass", "넘기기");

  return (
    <article
      className="career-dots-opp"
      data-unread={item.viewedAt ? undefined : ""}
    >
      <DotsLogo url={item.companyLogoUrl} size="card" />
      <div className="career-dots-opp-body">
        <header className="career-dots-opp-head">
          {/* The title opens the opportunity; its hit area covers the item (everything pressable sits above it). */}
          <BareButton
            type="button"
            className="career-dots-opp-open"
            aria-label={name}
            onClick={() => onToggleOpportunity(item)}
          >
            <span className="career-dots-opp-title">
              {companyOpportunity || !item.title.trim()
                ? item.companyName
                : item.title}
              {/* Not opened yet: a blue dot right after the title. */}
              {item.viewedAt ? null : (
                <span
                  className="career-dots-opp-unread"
                  role="img"
                  aria-label={t(
                    "career.dots.opportunities.unread",
                    "아직 안 본 추천"
                  )}
                />
              )}
            </span>
          </BareButton>
          <div className="career-dots-opp-side">
            {recommendedAgo ? (
              <span className="career-dots-opp-time">{recommendedAgo}</span>
            ) : null}
            {canMarkDotsApplied(item, onAppliedMyself) ||
            canBlockDotsCompany(item, onBlockCompany) ||
            canShareDotsOpportunity(item) ? (
              <DotsOpportunityMenu
                label={t("career.dots.menu.more", "{name} 더 보기", {
                  values: { name },
                })}
              >
                <DotsAppliedMyselfItem
                  item={item}
                  disabled={pending}
                  onAppliedMyself={onAppliedMyself}
                />
                <DotsBlockCompanyItem
                  item={item}
                  disabled={pending}
                  onBlockCompany={onBlockCompany}
                />
                <DotsShareItem item={item} />
              </DotsOpportunityMenu>
            ) : null}
          </div>
        </header>

        <p className="career-dots-opp-facts">
          {companyOpportunity ? null : canOpenCompany ? (
            <BareButton
              type="button"
              className="career-dots-opp-company"
              onClick={() => onOpenCompanyInfo?.(item)}
            >
              {item.companyName}
            </BareButton>
          ) : (
            <span className="career-dots-opp-company">{item.companyName}</span>
          )}
          {typeLabel ? (
            <span
              className="career-dots-opp-type"
              data-internal={isInternal || undefined}
            >
              {typeLabel}
            </span>
          ) : null}
          {description ? <span>{description}</span> : null}
          {deadline ? (
            <span data-tone={deadline.tone}>{deadline.label}</span>
          ) : null}
          {facts.map((fact, index) => (
            <span key={`${index}:${fact}`}>{fact}</span>
          ))}
        </p>

        {why || reasons.length || concerns.length ? (
          <div className="career-dots-opp-why">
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
        ) : null}

        <div className="career-dots-opp-actions">
          <BareButton
            type="button"
            className="career-dots-button"
            data-variant="primary"
            data-size="sm"
            disabled={pending || (!isInternal && expired)}
            onClick={() => {
              setPressed(null);
              if (isInternal) onPositive(item);
              else onApply(item);
            }}
          >
            {pending && pressed === null ? (
              <Loader2 aria-hidden className="animate-spin" />
            ) : null}
            {getDotsForwardLabel(item, t)}
          </BareButton>
          {/* 저장 and 넘기기 are icons; their names show on hover. */}
          <Tooltips
            text={
              isInternal
                ? t("career.history.keep.tooltip", "저장해두고 나중에 결정")
                : saveLabel
            }
          >
            <BareButton
              type="button"
              className="career-dots-opp-action"
              data-icon-only=""
              aria-label={saveLabel}
              disabled={pending}
              pending={pending && pressed === "save"}
              onClick={() => {
                setPressed("save");
                if (isInternal) onKeep(item);
                else onPositive(item);
              }}
            >
              {pending && pressed === "save" ? null : <Bookmark size={18} />}
            </BareButton>
          </Tooltips>
          <Tooltips text={passLabel}>
            <BareButton
              type="button"
              className="career-dots-opp-action"
              data-icon-only=""
              aria-label={passLabel}
              disabled={pending}
              pending={pending && pressed === "pass"}
              onClick={() => {
                setPressed("pass");
                onNegative(item);
              }}
            >
              {pending && pressed === "pass" ? null : <Cancel01 size={18} />}
            </BareButton>
          </Tooltips>
          {canAsk ? (
            <BareButton
              type="button"
              className="career-dots-opp-action career-dots-opp-ask"
              onClick={() => {
                if (ask()) navigation?.openChat();
              }}
            >
              <MessageCircleMore size={18} />
              {t("career.dots.opportunities.ask", "질문")}
            </BareButton>
          ) : null}
        </div>
      </div>
    </article>
  );
});
