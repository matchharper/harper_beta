import { useState } from "react";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { getInternalOpportunityDecisionAvailability } from "@/lib/career/internalOpportunityDecision";
import { formatRelativeTime } from "@/lib/utils";
import { parseNegativeFeedbackReason } from "../../history/FeedbackModal";
import { getCareerNegativeFeedbackOptions } from "../../opportunityTypeMeta";
import type { CareerHistoryOpportunity } from "../../types";
import { DotsKeptOpportunityMenu, type DotsKeptOpportunityActions } from "./DotsKeptOpportunityMenu";
import { DotsOpportunityRow, DotsRowSection } from "./DotsOpportunityRow";
import { getDotsOpportunityName } from "./labels";
import { describeProgressRow } from "./progressRowText";
import { getProgressRowStatus } from "./progressStatus";

type T = ReturnType<typeof useCareerT>;

/**
 * 끝난 기회, one of 보관's two lists (opened from 진행 상황): what the person marked 종료 and what they put away. A row
 * says only which of the two it is; why it ended is not something a record here tells. The segment above names the
 * list, so it has no heading of its own.
 */
export function DotsEndedList({
  items,
  pendingOpportunityIds,
  onOpenDetail,
  ...menuActions
}: DotsKeptOpportunityActions & {
  items: readonly CareerHistoryOpportunity[];
  pendingOpportunityIds?: ReadonlySet<string>;
  onOpenDetail: (item: CareerHistoryOpportunity) => unknown;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const [now] = useState(() => Date.now());
  return (
    <DotsRowSection id="career-dots-ended">
      {items.flatMap((item) => {
        const state = getProgressRowStatus({ item, application: null, now });
        if (!state) return [];
        const text = describeProgressRow({ key: item.id, item, application: null, state }, { t, locale, now });
        const pending = Boolean(pendingOpportunityIds?.has(item.id));
        return [
          <DotsOpportunityRow
            key={item.id}
            opportunityId={item.id}
            logoUrl={item.companyLogoUrl}
            name={text.name}
            tone={state.tone}
            status={text.status}
            fact={text.fact}
            factTone={text.factTone}
            onOpen={() => void onOpenDetail(item)}
            menu={<DotsKeptOpportunityMenu item={item} pending={pending} {...menuActions} />}
          />,
        ];
      })}
    </DotsRowSection>
  );
}

/** Why the person passed on a recommendation, when they said: the reasons they picked, then their own words. */
function passReason(item: CareerHistoryOpportunity, t: T) {
  const { customReason, selectedOptions } = parseNegativeFeedbackReason(item);
  const options = getCareerNegativeFeedbackOptions(item.opportunityType, t);
  return [
    ...selectedOptions.map((value) => options.find((option) => option.value === value)?.label ?? value),
    customReason.trim(),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * 넘긴 추천: the recommendations the person passed on, with when and, if they said, why. A posting can still be
 * kept from here (저장 moves it to 진행 상황); one that came through Harper can be taken back while its role is open
 * (되돌리기 returns it to 새 추천).
 */
export function DotsPassedList({
  items,
  pendingOpportunityIds,
  onOpenDetail,
  onSave,
  onRevert,
}: {
  items: readonly CareerHistoryOpportunity[];
  pendingOpportunityIds?: ReadonlySet<string>;
  onOpenDetail: (item: CareerHistoryOpportunity) => unknown;
  onSave: (item: CareerHistoryOpportunity) => unknown;
  onRevert: (item: CareerHistoryOpportunity) => unknown;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  return (
    <DotsRowSection id="career-dots-passed">
      {items.map((item) => {
        const name = getDotsOpportunityName(item);
        const internal = item.isInternal || item.sourceType === "internal";
        const pending = Boolean(pendingOpportunityIds?.has(item.id));
        const action = internal
          ? getInternalOpportunityDecisionAvailability(item).canRevert
            ? { label: t("career.dots.passed.revert", "되돌리기"), run: onRevert }
            : null
          : { label: t("career.dots.opportunities.keep", "저장"), run: onSave };
        return (
          <DotsOpportunityRow
            key={item.id}
            opportunityId={item.id}
            logoUrl={item.companyLogoUrl}
            name={name}
            tone="ended"
            status={t("career.dots.passed.status", "넘김")}
            fact={
              [formatRelativeTime(item.feedbackAt, locale), passReason(item, t)].filter(Boolean).join(" · ") ||
              null
            }
            onOpen={() => void onOpenDetail(item)}
            action={
              action ? (
                <BareButton
                  type="button"
                  className="career-dots-button"
                  data-size="sm"
                  disabled={pending}
                  onClick={() => void action.run(item)}
                >
                  {action.label}
                </BareButton>
              ) : null
            }
          />
        );
      })}
    </DotsRowSection>
  );
}
