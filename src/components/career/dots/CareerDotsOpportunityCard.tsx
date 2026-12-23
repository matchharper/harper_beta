import { memo, useEffect, useState } from "react";
import { Bookmark } from "@/components/animate-ui/icons/hugeicons/bookmark";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { MessageCircleMore } from "@/components/animate-ui/icons/hugeicons/message-circle-more";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { OpportunityType } from "@/lib/opportunityType";
import { cn, formatRelativeTime } from "@/lib/utils";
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
  DOTS_CONNECTED_BUTTON,
  getDotsForwardLabel,
  getDotsOpportunityName,
} from "./opportunities/labels";
import {
  getOpportunityFacts,
  getOpportunityWhy,
} from "./opportunities/opportunityCardText";
import { getCardDeadline } from "./opportunities/opportunityFacts";
import { Loading03 } from "@/components/animate-ui/icons/hugeicons/loading-03";
import { DotsIcon } from "./DotsIcon";
import { DotsButton } from "./CareerDotsControls";
import { dotsText } from "./DotsText";
import {
  DOTS_FEED_TEXT,
  DotsCompanyName,
  DotsFact,
  DotsFacts,
  DotsFeedActions,
  DotsFeedItem,
  dotsFeedAction,
} from "./opportunities/DotsFeed";

/** Harper's reasons and the points to check, as short lines each after a quiet dot; only the first few show. */
const BULLETS = "m-0 grid list-none gap-0.5 p-0";
const BULLET = "relative pl-3 before:absolute before:left-0 before:text-dots-tertiary before:content-['·']";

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
 * One recommendation in 추천, drawn like an item of muse.ai's feed: no card around it, the company's logo
 * at the left and everything else in one column beside it. The title with when it came, one line of who and the
 * facts that rule it in or out, why Harper picked it as plain text, then the answers in a row: the one that moves
 * it forward (apply, reach out, or accept what came through Harper) and 저장 · 넘기기 beside it as icons named on hover, 질문 at the far right.
 * Behind ⋯: 이미 지원했어요, 이 회사 추천 안 받기 and 공유하기. The title opens the opportunity, the company's name the company.
 */
export default memo(function CareerDotsOpportunityCard({
  item,
  pending,
  phone = false,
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
  /**
   * On a phone: the company's name on a line above the title beside a small logo, the title across the whole width,
   * no time (the list puts its date between the items) and no place or company size.
   */
  phone?: boolean;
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
  const facts = getOpportunityFacts(item, locale, t, undefined, {
    inList: true,
    withoutPlaceAndSize: phone,
  });
  const expired = isCareerHistoryOpportunityExpired(item);

  const why = getOpportunityWhy(item);
  const reasons = why
    ? []
    : item.recommendationReasons.filter((reason) => reason.trim());
  const concerns = (item.recommendationConcerns ?? []).filter((concern) =>
    concern.trim()
  );

  const name = getDotsOpportunityName(item);
  const recommendedAgo = phone ? null : formatRelativeTime(item.recommendedAt, locale);
  const companyName = (
    <DotsCompanyName onOpen={canOpenCompany ? () => onOpenCompanyInfo?.(item) : undefined}>
      {item.companyName}
    </DotsCompanyName>
  );
  // A company with no posting is its own title, so it has no line above it.
  const byline = phone && !companyOpportunity ? companyName : null;
  const description = companyOpportunity
    ? item.companyDescription?.trim()
    : null;
  const saveLabel = t("career.dots.opportunities.keep", "저장");
  const passLabel = isInternal
    ? getCareerNegativeActionLabel(item.opportunityType, t)
    : t("career.dots.opportunities.pass", "넘기기");

  return (
    <DotsFeedItem
      data-unread={item.viewedAt ? undefined : ""}
      logo={<DotsLogo url={item.companyLogoUrl} size={byline ? "bar" : "card"} />}
      byline={byline}
      title={companyOpportunity || !item.title.trim() ? item.companyName : item.title}
      label={name}
      open={{ onClick: () => onToggleOpportunity(item) }}
      unread={item.viewedAt ? null : t("career.dots.opportunities.unread", "아직 안 본 추천")}
      time={recommendedAgo}
      menu={
        canMarkDotsApplied(item, onAppliedMyself) ||
        canBlockDotsCompany(item, onBlockCompany) ||
        canShareDotsOpportunity(item) ? (
          <DotsOpportunityMenu
            label={t("career.dots.menu.more", "{name} 더 보기", {
              values: { name },
            })}
          >
            <DotsAppliedMyselfItem item={item} disabled={pending} onAppliedMyself={onAppliedMyself} />
            <DotsBlockCompanyItem item={item} disabled={pending} onBlockCompany={onBlockCompany} />
            <DotsShareItem item={item} />
          </DotsOpportunityMenu>
        ) : null
      }
    >
      {(!companyOpportunity && !byline) || typeLabel || description || deadline || facts.length ? (
        <DotsFacts>
          {companyOpportunity || byline ? null : companyName}
          {typeLabel ? <DotsFact tone={isInternal ? "harper" : "who"}>{typeLabel}</DotsFact> : null}
          {description ? <DotsFact>{description}</DotsFact> : null}
          {deadline ? <DotsFact tone={deadline.tone}>{deadline.label}</DotsFact> : null}
          {facts.map((fact, index) => (
            <DotsFact key={`${index}:${fact}`}>{fact}</DotsFact>
          ))}
        </DotsFacts>
      ) : null}

      {why || reasons.length || concerns.length ? (
        <div className={cn(DOTS_FEED_TEXT, "grid gap-2")}>
          {why ? <p className="line-clamp-4 @max-[440px]:line-clamp-3">{why}</p> : null}
          {reasons.length ? (
            <ul className={BULLETS}>
              {reasons.map((reason, index) => (
                <li key={index} className={cn(BULLET, "nth-[n+4]:hidden")}>
                  {reason}
                </li>
              ))}
            </ul>
          ) : null}
          {concerns.length ? (
            <div className={dotsText("meta", "flex items-baseline gap-2")}>
              <span className="flex-none font-dots-medium">{t("career.dots.opportunities.check", "확인할 점")}</span>
              <ul className={BULLETS}>
                {concerns.map((concern, index) => (
                  <li key={index} className={cn(BULLET, "nth-[n+3]:hidden")}>
                    {concern}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <DotsFeedActions>
        <DotsButton
          variant="primary"
          size="sm"
          className={isInternal ? DOTS_CONNECTED_BUTTON : undefined}
          disabled={pending || (!isInternal && expired)}
          onClick={() => {
            setPressed(null);
            if (isInternal) onPositive(item);
            else onApply(item);
          }}
        >
          {pending && pressed === null ? <DotsIcon icon={Loading03} variant="inline" spin /> : null}
          {getDotsForwardLabel(item, t)}
        </DotsButton>
        {/* 저장 and 넘기기 are icons set close together; their names show on hover. */}
        <Tooltips text={isInternal ? t("career.history.keep.tooltip", "저장해두고 나중에 결정") : saveLabel}>
          <BareButton
            type="button"
            className={dotsFeedAction({ iconOnly: true })}
            aria-label={saveLabel}
            disabled={pending}
            pending={pending && pressed === "save"}
            onClick={() => {
              setPressed("save");
              if (isInternal) onKeep(item);
              else onPositive(item);
            }}
          >
            {pending && pressed === "save" ? null : <DotsIcon icon={Bookmark} variant="control" />}
          </BareButton>
        </Tooltips>
        <Tooltips text={passLabel}>
          <BareButton
            type="button"
            className={cn(dotsFeedAction({ iconOnly: true }), "-ml-3 @max-[440px]:-ml-1.5")}
            aria-label={passLabel}
            disabled={pending}
            pending={pending && pressed === "pass"}
            onClick={() => {
              setPressed("pass");
              onNegative(item);
            }}
          >
            {pending && pressed === "pass" ? null : <DotsIcon icon={Cancel01} variant="control" />}
          </BareButton>
        </Tooltips>
        {/* 질문 keeps to the far right of the row, apart from the ways to decide. */}
        {canAsk ? (
          <BareButton
            type="button"
            className={cn(dotsFeedAction(), "ml-auto")}
            onClick={() => {
              if (ask()) navigation?.openChat();
            }}
          >
            <DotsIcon icon={MessageCircleMore} variant="control" />
            {t("career.dots.opportunities.ask", "질문")}
          </BareButton>
        ) : null}
      </DotsFeedActions>
    </DotsFeedItem>
  );
});
