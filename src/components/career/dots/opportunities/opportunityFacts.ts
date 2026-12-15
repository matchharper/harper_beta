import type { useCareerT } from "@/i18n/useCareerT";
import type { Locale } from "@/i18n/useMessage";
import {
  getOpportunityDeadlineLabel,
  isCareerHistoryOpportunityExpired,
} from "../../history/opportunityPostingStatus";
import type { CareerHistoryOpportunity } from "../../types";

type CareerTHelper = ReturnType<typeof useCareerT>;

const DAY_MS = 86_400_000;
/** A deadline this close is drawn in the attention color. */
export const DEADLINE_SOON_DAYS = 7;
export type CardDeadline = {
  label: string;
  /** critical: the posting is closed. attention: it closes within a week. */
  tone: "critical" | "attention" | "plain";
};

/** What leads a card's facts: the posting is closed, or when it closes. null when the posting names no deadline. */
export function getCardDeadline(
  item: Pick<CareerHistoryOpportunity, "expiresAt" | "isExpired" | "status">,
  locale: Locale,
  t: CareerTHelper,
  now = Date.now()
): CardDeadline | null {
  const closesAt = item.expiresAt ? Date.parse(item.expiresAt) : Number.NaN;
  const closed =
    isCareerHistoryOpportunityExpired({ expiresAt: null, isExpired: item.isExpired, status: item.status }) ||
    (Number.isFinite(closesAt) && closesAt <= now);
  if (closed) return { label: t("career.history.posting.closed", "마감됨"), tone: "critical" };
  if (!Number.isFinite(closesAt)) return null;

  const days = Math.ceil((closesAt - now) / DAY_MS);
  const label =
    days <= 10
      ? getOpportunityDeadlineLabel(item, locale, t, now)
      : t("career.dots.opportunities.closes_on", "{date} 마감", {
          values: {
            date: new Intl.DateTimeFormat(locale === "en" ? "en-US" : "ko-KR", {
              month: locale === "en" ? "short" : "long",
              day: "numeric",
            }).format(closesAt),
          },
        });
  return label ? { label, tone: days <= DEADLINE_SOON_DAYS ? "attention" : "plain" } : null;
}
